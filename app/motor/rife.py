"""RIFE (optical flow con IA) — red IFNet: arquitectura 4.7 (pesos rife4.9) y 4.25/4.26 (pesos rife4.26, 5 niveles).

Basado en hzwer/Practical-RIFE (MIT). Los pesos se cargan con torch.load(weights_only=True).
Funciona en GPU (CUDA en fp16, o Apple con MPS) o CPU.
"""
import torch
import torch.nn as nn
import torch.nn.functional as F

from . import gpu

_grid = {}


def warp(x, flow):
    k = (flow.shape[2], flow.shape[3], str(flow.device), flow.dtype)
    if k not in _grid:
        h = torch.linspace(-1.0, 1.0, flow.shape[3], device=flow.device, dtype=flow.dtype).view(1, 1, 1, -1).expand(1, -1, flow.shape[2], -1)
        v = torch.linspace(-1.0, 1.0, flow.shape[2], device=flow.device, dtype=flow.dtype).view(1, 1, -1, 1).expand(1, -1, -1, flow.shape[3])
        _grid[k] = torch.cat([h, v], 1)
    flow = torch.cat([flow[:, 0:1] / ((x.shape[3] - 1.0) / 2.0),
                      flow[:, 1:2] / ((x.shape[2] - 1.0) / 2.0)], 1)
    g = (_grid[k].expand(flow.shape[0], -1, -1, -1) + flow).permute(0, 2, 3, 1)
    return gpu.grid_sample(x, g, mode='bilinear', padding_mode='border', align_corners=True)


def conv(i, o, k=3, s=1, p=1, d=1):
    return nn.Sequential(nn.Conv2d(i, o, k, s, p, dilation=d, bias=True), nn.LeakyReLU(0.2, True))


class ResConv(nn.Module):
    def __init__(self, c, dilation=1):
        super().__init__()
        self.conv = nn.Conv2d(c, c, 3, 1, dilation, dilation=dilation, groups=1)
        self.beta = nn.Parameter(torch.ones((1, c, 1, 1)), requires_grad=False)
        self.relu = nn.LeakyReLU(0.2, True)

    def forward(self, x):
        return self.relu(self.conv(x) * self.beta + x)


class IFBlock(nn.Module):
    def __init__(self, in_planes, c=64):
        super().__init__()
        self.conv0 = nn.Sequential(conv(in_planes, c // 2, 3, 2, 1), conv(c // 2, c, 3, 2, 1))
        self.convblock = nn.Sequential(*[ResConv(c) for _ in range(8)])
        self.lastconv = nn.Sequential(nn.ConvTranspose2d(c, 4 * 6, 4, 2, 1), nn.PixelShuffle(2))

    def forward(self, x, flow=None, scale=1):
        x = F.interpolate(x, scale_factor=1.0 / scale, mode='bilinear', align_corners=False)
        if flow is not None:
            flow = F.interpolate(flow, scale_factor=1.0 / scale, mode='bilinear', align_corners=False) / scale
            x = torch.cat((x, flow), 1)
        feat = self.convblock(self.conv0(x))
        tmp = self.lastconv(feat)
        tmp = F.interpolate(tmp, scale_factor=scale, mode='bilinear', align_corners=False)
        return tmp[:, :4] * scale, tmp[:, 4:5]


class IFNet(nn.Module):
    def __init__(self):
        super().__init__()
        self.block0 = IFBlock(7 + 8, c=192)
        self.block1 = IFBlock(8 + 4 + 8, c=128)
        self.block2 = IFBlock(8 + 4 + 8, c=96)
        self.block3 = IFBlock(8 + 4 + 8, c=64)
        self.encode = nn.Sequential(nn.Conv2d(3, 16, 3, 2, 1), nn.ConvTranspose2d(16, 4, 4, 2, 1))

    @torch.inference_mode()
    def forward(self, img0, img1, t=0.5, scale_list=(8, 4, 2, 1), ensemble=False):
        n, c, h, w = img0.shape
        ph, pw = ((h - 1) // 64 + 1) * 64, ((w - 1) // 64 + 1) * 64
        pad = (0, pw - w, 0, ph - h)
        img0 = gpu.a_red(F.pad(img0.clamp(0, 1), pad))
        img1 = gpu.a_red(F.pad(img1.clamp(0, 1), pad))
        ts = img0[:, :1] * 0 + t
        f0, f1 = self.encode(img0), self.encode(img1)
        blocks = [self.block0, self.block1, self.block2, self.block3]
        flow = mask = None
        wi0, wi1 = img0, img1
        for i, blk in enumerate(blocks):
            if flow is None:
                flow, mask = blk(torch.cat((img0, img1, f0, f1, ts), 1), None, scale=scale_list[i])
                if ensemble:
                    f_, m_ = blk(torch.cat((img1, img0, f1, f0, 1 - ts), 1), None, scale=scale_list[i])
                    flow = (flow + torch.cat((f_[:, 2:4], f_[:, :2]), 1)) / 2
                    mask = (mask + (-m_)) / 2
            else:
                wf0, wf1 = warp(f0, flow[:, :2]), warp(f1, flow[:, 2:4])
                fd, m0 = blk(torch.cat((wi0, wi1, wf0, wf1, ts, mask), 1), flow, scale=scale_list[i])
                if ensemble:
                    f_, m_ = blk(torch.cat((wi1, wi0, wf1, wf0, 1 - ts, -mask), 1),
                                 torch.cat((flow[:, 2:4], flow[:, :2]), 1), scale=scale_list[i])
                    fd = (fd + torch.cat((f_[:, 2:4], f_[:, :2]), 1)) / 2
                    mask = (m0 + (-m_)) / 2
                else:
                    mask = m0
                flow = flow + fd
            wi0, wi1 = warp(img0, flow[:, :2]), warp(img1, flow[:, 2:4])
        m = torch.sigmoid(mask)
        out = wi0 * m + wi1 * (1 - m)
        return out[:, :, :h, :w]


class Head(nn.Module):
    """Codificador de rasgos de la 4.25/4.26 (4 canales a resolución completa)."""

    def __init__(self):
        super().__init__()
        self.cnn0 = nn.Conv2d(3, 16, 3, 2, 1)
        self.cnn1 = nn.Conv2d(16, 16, 3, 1, 1)
        self.cnn2 = nn.Conv2d(16, 16, 3, 1, 1)
        self.cnn3 = nn.ConvTranspose2d(16, 4, 4, 2, 1)
        self.relu = nn.LeakyReLU(0.2, True)

    def forward(self, x):
        x = self.relu(self.cnn0(x))
        x = self.relu(self.cnn1(x))
        x = self.relu(self.cnn2(x))
        return self.cnn3(x)


class IFBlock426(nn.Module):
    """Como IFBlock, pero además de flujo y máscara devuelve 8 canales de rasgos para el nivel siguiente."""

    def __init__(self, in_planes, c=64):
        super().__init__()
        self.conv0 = nn.Sequential(conv(in_planes, c // 2, 3, 2, 1), conv(c // 2, c, 3, 2, 1))
        self.convblock = nn.Sequential(*[ResConv(c) for _ in range(8)])
        self.lastconv = nn.Sequential(nn.ConvTranspose2d(c, 4 * 13, 4, 2, 1), nn.PixelShuffle(2))

    def forward(self, x, flow=None, scale=1):
        x = F.interpolate(x, scale_factor=1.0 / scale, mode='bilinear', align_corners=False)
        if flow is not None:
            flow = F.interpolate(flow, scale_factor=1.0 / scale, mode='bilinear', align_corners=False) / scale
            x = torch.cat((x, flow), 1)
        tmp = self.lastconv(self.convblock(self.conv0(x)))
        tmp = F.interpolate(tmp, scale_factor=scale, mode='bilinear', align_corners=False)
        return tmp[:, :4] * scale, tmp[:, 4:5], tmp[:, 5:]


class IFNet426(nn.Module):
    """IFNet de Practical-RIFE 4.25/4.26: 5 niveles (de 1/16 a resolución completa). Las escalas que recibe son las
    mismas que la 4.7 (8, 4, 2, 1): delante se agrega un nivel al doble de la primera."""

    def __init__(self):
        super().__init__()
        self.block0 = IFBlock426(7 + 8, c=192)
        self.block1 = IFBlock426(8 + 4 + 8 + 8, c=128)
        self.block2 = IFBlock426(8 + 4 + 8 + 8, c=96)
        self.block3 = IFBlock426(8 + 4 + 8 + 8, c=64)
        self.block4 = IFBlock426(8 + 4 + 8 + 8, c=32)
        self.encode = Head()

    @torch.inference_mode()
    def forward(self, img0, img1, t=0.5, scale_list=(8, 4, 2, 1), ensemble=False):
        escalas = [scale_list[0] * 2] + list(scale_list)
        n, c, h, w = img0.shape
        m = max(128, int(16 * escalas[0]))
        ph, pw = ((h - 1) // m + 1) * m, ((w - 1) // m + 1) * m
        pad = (0, pw - w, 0, ph - h)
        img0 = gpu.a_red(F.pad(img0.clamp(0, 1), pad))
        img1 = gpu.a_red(F.pad(img1.clamp(0, 1), pad))
        ts = img0[:, :1] * 0 + t
        f0, f1 = self.encode(img0), self.encode(img1)
        blocks = [self.block0, self.block1, self.block2, self.block3, self.block4]
        flow = mask = feat = None
        wi0, wi1 = img0, img1
        for i, blk in enumerate(blocks):
            if flow is None:
                flow, mask, feat = blk(torch.cat((img0, img1, f0, f1, ts), 1), None, scale=escalas[i])
            else:
                wf0, wf1 = warp(f0, flow[:, :2]), warp(f1, flow[:, 2:4])
                fd, mask, feat = blk(torch.cat((wi0, wi1, wf0, wf1, ts, mask, feat), 1), flow, scale=escalas[i])
                flow = flow + fd
            wi0, wi1 = warp(img0, flow[:, :2]), warp(img1, flow[:, 2:4])
        m_ = torch.sigmoid(mask)
        out = wi0 * m_ + wi1 * (1 - m_)
        return out[:, :, :h, :w]


def cargar(path, device="cpu", half=False):
    sd = torch.load(path, map_location="cpu", weights_only=True)
    sd = {k.replace("module.", ""): v for k, v in sd.items()}
    # la 4.25/4.26 se reconoce por el quinto nivel; sus partes de entrenamiento (teacher, caltime) no se usan
    net = IFNet426() if any(k.startswith("block4.") for k in sd) else IFNet()
    sd = {k: v for k, v in sd.items() if not k.startswith(("teacher.", "caltime."))}
    res = net.load_state_dict(sd, strict=False)
    if res.missing_keys:
        raise RuntimeError("Pesos de RIFE incompletos: %s" % res.missing_keys[:5])
    net.eval().to(device)
    if half:
        net.half()
    return net
