"""Regulador de temperatura y uso de la placa para los trabajos largos (render y análisis).

Una notebook con la GPU y el procesador al máximo durante media hora puede llegar al límite de temperatura o de
potencia y apagarse. El regulador mide la placa NVIDIA (temperatura, uso y potencia, con NVML) y, cuando se acerca
al límite, mete pausas cortas entre cuadros: baja el ciclo de trabajo, y con él el calor y el consumo de la GPU y
del procesador (FFmpeg también espera). Cuando se enfría, vuelve de a poco a la velocidad máxima.

En una Mac no hay temperatura de la GPU a mano (sin permisos de administrador), pero macOS informa el "estado
térmico" del equipo (NSProcessInfo.thermalState: normal, elevado, alto, crítico), que es lo que usa el propio sistema
para bajar la velocidad. Con "alto" o "crítico" el regulador frena; con "elevado" no vuelve a acelerar.

Sin NVIDIA ni Mac no hace nada. REENCUADRE_SIN_REGULADOR=1 lo apaga.
"""
import os
import sys
import time

USO_MAX = 95      # % de uso de la GPU que no se pasa: deja margen para no quedar clavado en 98-100 %
TEMP_MAX = 80     # °C de la GPU (o 8 °C debajo del umbral en que la placa se frena sola, si es menor)
POT_MAX = 0.92    # fracción del límite de potencia de la placa
CICLO_MIN = 0.3   # como mucho la deja en el 30 % de la velocidad máxima
MEDIR_CADA = 1.0  # segundos entre mediciones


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


class Regulador:
    def __init__(self, activo=True):
        self.mac = None
        self.estado_mac = None
        self.nv = None
        self.h = None
        self.ciclo = 1.0
        self.temp = self.uso = self.pot = None
        self.t_obj = TEMP_MAX
        self.lim_pot = None
        self.pausado = 0.0
        self.t_med = 0.0
        self.t_fin = time.perf_counter()
        if not activo or os.environ.get("REENCUADRE_SIN_REGULADOR") == "1":
            return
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
        try:
            frena = nv.nvmlDeviceGetTemperatureThreshold(self.h, nv.NVML_TEMPERATURE_THRESHOLD_SLOWDOWN)
            if frena and frena > 60:
                self.t_obj = min(TEMP_MAX, int(frena) - 8)
        except Exception:
            pass
        try:
            self.lim_pot = nv.nvmlDeviceGetEnforcedPowerLimit(self.h) / 1000.0
        except Exception:
            self.lim_pot = None

    @property
    def activo(self):
        return self.nv is not None or self.mac is not None

    def _medir_mac(self):
        try:
            e = self.mac.estado()
        except Exception:
            return
        self.estado_mac = e
        if e >= 3:
            self.ciclo *= 0.75                     # crítico: frena fuerte
        elif e == 2:
            self.ciclo *= 0.9                      # alto: frena
        elif e == 0:
            self.ciclo = min(1.0, self.ciclo * 1.05 + 0.01)  # normal: vuelve a acelerar de a poco
        self.ciclo = max(CICLO_MIN, min(1.0, self.ciclo))  # elevado (1): se queda donde está

    def _medir(self):
        if self.mac is not None:
            return self._medir_mac()
        nv = self.nv
        try:
            self.temp = int(nv.nvmlDeviceGetTemperature(self.h, nv.NVML_TEMPERATURE_GPU))
            self.uso = int(nv.nvmlDeviceGetUtilizationRates(self.h).gpu)
        except Exception:
            return
        try:
            self.pot = nv.nvmlDeviceGetPowerUsage(self.h) / 1000.0
        except Exception:
            self.pot = None
        pot_alta = bool(self.pot and self.lim_pot and self.pot >= POT_MAX * self.lim_pot)
        if self.temp >= self.t_obj + 4:
            self.ciclo *= 0.8                      # se pasó: frena fuerte
        elif self.temp >= self.t_obj or self.uso >= USO_MAX or pot_alta:
            self.ciclo *= 0.92                     # en el límite: frena un poco
        elif self.temp <= self.t_obj - 4 and self.uso < USO_MAX - 5 and not pot_alta:
            self.ciclo = min(1.0, self.ciclo * 1.05 + 0.01)  # con margen: vuelve a acelerar de a poco
        self.ciclo = max(CICLO_MIN, min(1.0, self.ciclo))

    def paso(self):
        """Llamar una vez por cuadro, después de su trabajo. Pausa lo necesario y devuelve los segundos pausados."""
        if not self.activo:
            return 0.0
        ahora = time.perf_counter()
        trabajo = max(0.0, ahora - self.t_fin)
        if ahora - self.t_med >= MEDIR_CADA:
            self._medir()
            self.t_med = ahora
        espera = 0.0
        if self.ciclo < 0.999:
            espera = min(1.0, trabajo * (1.0 / self.ciclo - 1.0))
            if espera > 0:
                time.sleep(espera)
                self.pausado += espera
        self.t_fin = time.perf_counter()
        return espera

    def texto(self):
        if self.mac is not None:
            if self.estado_mac is None:
                return ""
            t = "temperatura de la Mac %s" % ESTADOS_MAC[max(0, min(3, self.estado_mac))]
            if self.ciclo < 0.99:
                t += " · regulando al %d %%" % round(100 * self.ciclo)
            return t
        if self.nv is None or self.temp is None:
            return ""
        t = "GPU %d °C · %d %%" % (self.temp, self.uso)
        if self.ciclo < 0.99:
            t += " · regulando al %d %%" % round(100 * self.ciclo)
        return t

    def resumen(self):
        if self.mac is not None:
            return {"mac": True, "pausado_s": round(self.pausado, 1), "ciclo_final": round(self.ciclo, 2)}
        if self.nv is None:
            return None
        return {"temp_obj": self.t_obj, "pausado_s": round(self.pausado, 1), "ciclo_final": round(self.ciclo, 2)}
