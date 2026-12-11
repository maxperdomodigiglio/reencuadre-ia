"""Regulador de temperatura y uso de la placa para los trabajos largos (render y análisis).

Una notebook con la GPU y el procesador al máximo durante media hora puede llegar al límite de temperatura o de
potencia y apagarse. El regulador mide la placa NVIDIA (temperatura, uso y potencia, con NVML) y, cuando se acerca
al límite, mete pausas cortas entre cuadros: baja el ciclo de trabajo, y con él el calor y el consumo de la GPU y
del procesador (FFmpeg también espera). Cuando se enfría, vuelve de a poco a la velocidad máxima.

En una Mac no hay temperatura de la GPU a mano (sin permisos de administrador), pero macOS informa el "estado
térmico" del equipo (NSProcessInfo.thermalState: normal, elevado, alto, crítico), que es lo que usa el propio sistema
para bajar la velocidad. Con "alto" o "crítico" el regulador frena; con "elevado" no vuelve a acelerar.

Si igual se pasa (notebook muy cargada, ventiladores al máximo), hace una pausa de enfriamiento: deja de trabajar
del todo hasta que la placa baja unos grados y sigue más despacio.

Niveles (op "regular"):
  seguro   (o True; "normal" y "fuerte" de versiones anteriores también) el que se usa por defecto: apunta a 80 °C
           (o a 8 °C debajo del umbral de la placa) y también frena con la potencia cerca del límite, porque en una
           notebook lo que la apaga es el calor de todo el equipo (procesador + placa), no solo la GPU. Más lento,
           pero no se apaga.
  rapido   frena solo cerca del límite propio de la GPU, sin mirar la potencia. En una PC de escritorio bien
           ventilada va bien; en una notebook (y más con calor) puede apagarse: en la 1.8.0 era el normal y una
           notebook con RTX 4080 se apagó dos veces con la GPU a menos de 85 °C.
  apagado  (o False) solo atiende la pausa a mano.

También atiende la pausa a mano del trabajo (botón Pausar) y avisa si la notebook está a batería (va mucho más lenta).
Sin NVIDIA ni Mac solo atiende la pausa a mano. REENCUADRE_SIN_REGULADOR=1 apaga la regulación.
"""
import os
import sys
import time

# nivel: (objetivo máximo en °C, grados debajo del umbral de la placa, pausa si pasa el objetivo por, la pausa
#         termina este tanto debajo, pausa máxima en s, frena por potencia, ciclo mínimo)
NIVELES = {
    "rapido": {"t_max": 87, "t_min": 80, "bajo_umbral": 4, "pausa_sobre": 5, "pausa_hasta": 3, "pausa_max": 90, "potencia": False,
               "ciclo_min": 0.45},
    "seguro": {"t_max": 80, "t_min": 60, "bajo_umbral": 8, "pausa_sobre": 6, "pausa_hasta": 8, "pausa_max": 240, "potencia": True,
               "ciclo_min": 0.25},
}
T_SIN_DATO = 83   # objetivo "rapido" si la placa no informa su umbral
POT_MAX = 0.92    # (seguro) fracción del límite de potencia de la placa
ESPERA_MAX = 6.0  # segundos de espera como mucho entre cuadro y cuadro
MEDIR_CADA = 1.0  # segundos entre mediciones
TEMP_MAX = NIVELES["seguro"]["t_max"]  # compatibilidad


def nivel(valor):
    """op["regular"] -> "seguro" | "rapido" | None (apagado). Ante la duda, seguro."""
    if valor is False:
        return None
    v = str(valor).lower() if valor is not None else ""
    if v in ("rapido", "rápido"):
        return "rapido"
    if v in ("apagado", "no", "0", "false", "off"):
        return None
    return "seguro"


ESTADOS_MAC = ("normal", "elevada", "alta", "crítica")


class _TermicoMac:
    """NSProcessInfo.processInfo.thermalState con ctypes (sin PyObjC): 0 normal, 1 elevado, 2 alto, 3 crítico."""

    def __init__(self):
        import ctypes
        import ctypes.util
        objc = ctypes.cdll.LoadLibrary(ctypes.util.find_library("objc"))
        ctypes.cdll.LoadLibrary("/System/Library/Frameworks/Foundation.framework/Foundation")
        objc.objc_getClass.restype = ctypes.c_void_p
        objc.objc_getClass.argtypes = [ctypes.c_char_p]
        objc.sel_registerName.restype = ctypes.c_void_p
        objc.sel_registerName.argtypes = [ctypes.c_char_p]
        envio = ctypes.cast(objc.objc_msgSend, ctypes.c_void_p).value
        objeto = ctypes.CFUNCTYPE(ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)(envio)
        self._entero = ctypes.CFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.c_void_p)(envio)
        self._pi = objeto(objc.objc_getClass(b"NSProcessInfo"), objc.sel_registerName(b"processInfo"))
        self._sel = objc.sel_registerName(b"thermalState")
        if not self._pi:
            raise RuntimeError("sin NSProcessInfo")
        self.estado()

    def estado(self):
        return int(self._entero(self._pi, self._sel))


def enchufada():
    """True / False si se sabe si la PC está enchufada (notebook), None si no se sabe."""
    if os.name != "nt":
        return None
    try:
        import ctypes

        class _Estado(ctypes.Structure):
            _fields_ = [("ACLineStatus", ctypes.c_ubyte), ("BatteryFlag", ctypes.c_ubyte), ("BatteryLifePercent", ctypes.c_ubyte),
                        ("SystemStatusFlag", ctypes.c_ubyte), ("BatteryLifeTime", ctypes.c_ulong), ("BatteryFullLifeTime", ctypes.c_ulong)]
        e = _Estado()
        if not ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(e)):
            return None
        if e.BatteryFlag == 128:  # sin batería: PC de escritorio
            return None
        return {0: False, 1: True}.get(e.ACLineStatus)
    except Exception:
        return None


class Regulador:
    def __init__(self, activo=True, cancel=None, aviso=None):
        """activo: True/"seguro", "rapido" o False/"apagado". cancel: threading.Event del trabajo (si trae .pausa,
        también la pausa a mano). aviso(texto): para mostrar el estado mientras está en pausa."""
        self.cancel = cancel
        self.pausa = getattr(cancel, "pausa", None)
        self.aviso = aviso
        self.enfriando = None
        self.n_pausas = 0
        self.bateria = False
        self.t_bat = 0.0
        self.mac = None
        self.estado_mac = None
        self.nv = None
        self.h = None
        self.ciclo = 1.0
        self.temp = self.uso = self.pot = None
        self.nivel = nivel(activo)
        self.cfg = NIVELES[self.nivel or "seguro"]
        self.t_obj = T_SIN_DATO if self.nivel == "rapido" else self.cfg["t_max"]
        self.lim_pot = None
        self.pausado = 0.0
        self.frenado = 0.0     # segundos de espera por ir más despacio (sin contar las pausas de enfriamiento)
        self.t_med = 0.0
        self.t0 = self.t_fin = time.perf_counter()
        self.t_max_vista = None
        if self.nivel is None or os.environ.get("REENCUADRE_SIN_REGULADOR") == "1":
            self.regular = False
            return
        self.regular = True
        if sys.platform == "darwin":
            try:
                self.mac = _TermicoMac()
            except Exception:
                self.mac = None
            return
        try:
            import pynvml as nv
            nv.nvmlInit()
            self.h = nv.nvmlDeviceGetHandleByIndex(0)
            self.nv = nv
        except Exception:
            self.nv = None
            return
        # objetivo: unos grados debajo de donde la placa se frenaría sola (y de su temperatura máxima de trabajo),
        # entre t_min y t_max ("seguro": como mucho 80 °C; "rapido": entre 80 y 87 °C).
        umbrales = []
        for nombre, margen in (("NVML_TEMPERATURE_THRESHOLD_SLOWDOWN", self.cfg["bajo_umbral"]),
                               ("NVML_TEMPERATURE_THRESHOLD_GPU_MAX", 2)):
            try:
                v = nv.nvmlDeviceGetTemperatureThreshold(self.h, getattr(nv, nombre))
                if v and v > 60:
                    umbrales.append(int(v) - margen)
            except Exception:
                pass
        if umbrales:
            self.t_obj = max(self.cfg["t_min"], min(self.cfg["t_max"], min(umbrales)))
        try:
            self.lim_pot = nv.nvmlDeviceGetEnforcedPowerLimit(self.h) / 1000.0
        except Exception:
            self.lim_pot = None

    @property
    def activo(self):
        return self.nv is not None or self.mac is not None

    def _avisar(self, texto):
        if self.aviso is not None:
            try:
                self.aviso(texto)
            except Exception:
                pass

    def _cancelado(self):
        return self.cancel is not None and self.cancel.is_set()

    def _pausa_manual(self):
        """Espera mientras el trabajo esté en pausa (botón Pausar). Devuelve los segundos esperados."""
        if self.pausa is None or not self.pausa.is_set():
            return 0.0
        t0 = time.perf_counter()
        while self.pausa.is_set() and not self._cancelado():
            extra = (" · " + self.texto()) if self.texto() else ""
            self._avisar("En pausa: tocá Seguir para continuar" + extra)
            time.sleep(0.5)
            if self.nv is not None or self.mac is not None:
                self._medir(solo_leer=True)
        self.t_fin = time.perf_counter()
        return self.t_fin - t0

    def _caliente(self):
        if self.mac is not None:
            return self.estado_mac is not None and self.estado_mac >= 3
        return self.temp is not None and self.temp >= self.t_obj + self.cfg["pausa_sobre"]

    def _frio(self):
        if self.mac is not None:
            return self.estado_mac is not None and self.estado_mac <= (1 if self.nivel == "seguro" else 2)
        return self.temp is not None and self.temp <= self.t_obj - self.cfg["pausa_hasta"]

    def _enfriar(self):
        """Pausa de enfriamiento: no trabaja hasta que la placa baja varios grados (o pasan PAUSA_MAX segundos)."""
        t0 = time.perf_counter()
        self.n_pausas += 1
        while not self._cancelado() and time.perf_counter() - t0 < self.cfg["pausa_max"]:
            self._medir(solo_leer=True)
            if self._frio():
                break
            if self.mac is not None:
                self.enfriando = "Mac %s" % ESTADOS_MAC[max(0, min(3, self.estado_mac or 0))]
            else:
                self.enfriando = "%s °C → %d °C" % (self.temp if self.temp is not None else "?",
                                                    self.t_obj - self.cfg["pausa_hasta"])
            self._avisar("Pausa para enfriar la %s: %s · %d s" % ("Mac" if self.mac is not None else "GPU", self.enfriando,
                                                                     time.perf_counter() - t0))
            time.sleep(2.0)
        self.enfriando = None
        self.ciclo = min(self.ciclo, 0.6 if self.nivel == "seguro" else 0.8)  # sigue más despacio
        self.t_fin = time.perf_counter()
        espera = self.t_fin - t0
        self.pausado += espera
        return espera

    def _medir_mac(self, solo_leer=False):
        try:
            e = self.mac.estado()
        except Exception:
            return
        self.estado_mac = e
        if solo_leer:
            return
        seguro = self.nivel == "seguro"
        if e >= 3:
            self.ciclo *= 0.75                     # crítico: frena fuerte
        elif e == 2:
            self.ciclo *= 0.9 if seguro else 0.97  # alto: frena (en "rapido", poco: macOS ya baja la velocidad solo)
        elif e == 0 or (e == 1 and not seguro):
            self.ciclo = min(1.0, self.ciclo * 1.08 + 0.02)  # vuelve a acelerar
        self.ciclo = max(self.cfg["ciclo_min"], min(1.0, self.ciclo))

    def _medir(self, solo_leer=False):
        ahora = time.perf_counter()
        if ahora - self.t_bat > 30:
            self.t_bat = ahora
            self.bateria = enchufada() is False
        if self.mac is not None:
            return self._medir_mac(solo_leer)
        nv = self.nv
        if nv is None:
            return
        try:
            self.temp = int(nv.nvmlDeviceGetTemperature(self.h, nv.NVML_TEMPERATURE_GPU))
            self.uso = int(nv.nvmlDeviceGetUtilizationRates(self.h).gpu)
        except Exception:
            return
        if solo_leer:
            return
        try:
            self.pot = nv.nvmlDeviceGetPowerUsage(self.h) / 1000.0
        except Exception:
            self.pot = None
        self.t_max_vista = max(self.t_max_vista or 0, self.temp)
        # la potencia cerca del límite frena en "seguro" (calor de todo el equipo, no solo de la GPU); en "rapido" no
        pot_alta = bool(self.cfg["potencia"] and self.pot and self.lim_pot and self.pot >= POT_MAX * self.lim_pot)
        if self.temp >= self.t_obj + 3:
            self.ciclo *= 0.85                     # se pasó: frena fuerte
        elif self.temp >= self.t_obj or pot_alta:
            self.ciclo *= 0.95                     # en el límite: frena un poco
        elif self.temp <= self.t_obj - (4 if self.nivel == "seguro" else 2):
            self.ciclo = min(1.0, self.ciclo * (1.05 if self.nivel == "seguro" else 1.1) + 0.02)  # con margen: acelera
        self.ciclo = max(self.cfg["ciclo_min"], min(1.0, self.ciclo))

    def paso(self):
        """Llamar una vez por cuadro, después de su trabajo. Pausa lo necesario y devuelve los segundos pausados."""
        espera = self._pausa_manual()
        if not self.activo or not getattr(self, "regular", False):
            self.t_fin = time.perf_counter()
            return espera
        ahora = time.perf_counter()
        trabajo = max(0.0, ahora - self.t_fin)
        if ahora - self.t_med >= MEDIR_CADA:
            self._medir()
            self.t_med = ahora
            if self._caliente():
                return espera + self._enfriar()
        if self.ciclo < 0.999:
            e = min(ESPERA_MAX, trabajo * (1.0 / self.ciclo - 1.0))
            if e > 0:
                time.sleep(e)
                self.frenado += e
                espera += e
        self.t_fin = time.perf_counter()
        return espera

    def texto(self):
        bat = " · ⚠ a batería: enchufala para que vaya rápido" if self.bateria else ""
        pausas = " · %d pausa%s para enfriar" % (self.n_pausas, "" if self.n_pausas == 1 else "s") if self.n_pausas else ""
        if self.mac is not None:
            if self.estado_mac is None:
                return bat.lstrip(" ·")
            t = "temperatura de la Mac %s" % ESTADOS_MAC[max(0, min(3, self.estado_mac))]
            if self.ciclo < 0.99:
                t += " · regulando al %d %%" % round(100 * self.ciclo)
            return t + pausas + bat
        if self.nv is None or self.temp is None:
            return bat.lstrip(" ·")
        t = "GPU %d °C (tope %d) · %d %%" % (self.temp, self.t_obj, self.uso)
        if self.ciclo < 0.99:
            t += " · regulando al %d %%" % round(100 * self.ciclo)
        return t + pausas + bat

    def resumen(self):
        """Cuánto frenó: segundos en pausas de enfriamiento, segundos de espera por ir más despacio y qué parte del
        tiempo total fue espera."""
        total = max(1e-6, time.perf_counter() - self.t0)
        base = {"nivel": self.nivel or "apagado", "pausado_s": round(self.pausado, 1), "frenado_s": round(self.frenado, 1),
                "espera_pct": round(100 * (self.pausado + self.frenado) / total, 1), "ciclo_final": round(self.ciclo, 2),
                "pausas": self.n_pausas}
        if self.mac is not None:
            return dict(base, mac=True)
        if self.nv is None:
            return None
        return dict(base, temp_obj=self.t_obj, temp_max=self.t_max_vista)
