"""Upscale con IA: Real-ESRGAN "realesr-general-x4v3" (red compacta SRVGGNet, x4).

Basado en xinntao/Real-ESRGAN (BSD-3). Pesos cargados con torch.load(weights_only=True).
"""
import torch
import torch.nn as nn
import torch.nn.functional as F


class SRVGGNetCompact(nn.Module):
    def __init__(self, num_in_ch=3, num_out_ch=3, num_feat=64, num_conv=32, upscale=4):
        super().__init__()
        self.upscale = upscale
        self.body = nn.ModuleList()
        self.body.append(nn.Conv2d(num_in_ch, num_feat, 3, 1, 1))
        self.body.append(nn.PReLU(num_parameters=num_feat))
        for _ in range(num_conv):
            self.body.append(nn.Conv2d(num_feat, num_feat, 3, 1, 1))
            self.body.append(nn.PReLU(num_parameters=num_feat))
        self.body.append(nn.Conv2d(num_feat, num_out_ch * upscale * upscale, 3, 1, 1))
        self.upsampler = nn.PixelShuffle(upscale)

    @torch.inference_mode()
    def forward(self, x):
        out = x
        for layer in self.body:
            out = layer(out)
        out = self.upsampler(out)
        return out + F.interpolate(x, scale_factor=self.upscale, mode="nearest")


def cargar(path, device="cpu", half=False):
    sd = torch.load(path, map_location="cpu", weights_only=True)
    sd = sd.get("params_ema", sd.get("params", sd))
    net = SRVGGNetCompact()
    net.load_state_dict(sd, strict=True)
    net.eval().to(device)
    if half:
        net.half()
    return net


@torch.inference_mode()
def escalar(net, x, tile=None):
    """x: [1,3,h,w] en 0..1. Devuelve x4. Procesa por bloques con solapamiento si la imagen es grande.
    El bloque depende de la memoria de la placa; la entrada se rellena a un múltiplo de 32 (así las convoluciones
    repiten tamaños y la placa reusa el algoritmo más rápido)."""
    from . import gpu
    _, _, h, w = x.shape
    if tile is None:
        tile = gpu.bloque_ia(x.device)
    if h * w <= tile * tile:
        ph, pw = (-h) % 32, (-w) % 32
        xi = F.pad(x, (0, pw, 0, ph), mode="replicate") if (ph or pw) else x
        return net(gpu.a_red(xi))[:, :, :h * 4, :w * 4].clamp_(0, 1)
    pad = 16
    out = torch.zeros((1, 3, h * 4, w * 4), device=x.device, dtype=x.dtype)
    for y0 in range(0, h, tile):
        for x0 in range(0, w, tile):
            y1, x1 = min(h, y0 + tile), min(w, x0 + tile)
            ya, xa = max(0, y0 - pad), max(0, x0 - pad)
            yb, xb = min(h, y1 + pad), min(w, x1 + pad)
            r = net(gpu.a_red(x[:, :, ya:yb, xa:xb]))
            out[:, :, y0 * 4:y1 * 4, x0 * 4:x1 * 4] = r[:, :, (y0 - ya) * 4:(y0 - ya + y1 - y0) * 4, (x0 - xa) * 4:(x0 - xa + x1 - x0) * 4]
    return out.clamp_(0, 1)
