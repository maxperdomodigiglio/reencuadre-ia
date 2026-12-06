"""Regulador de temperatura y uso de la placa para los trabajos largos (render y análisis).

Una notebook con la GPU y el procesador al máximo durante media hora puede llegar al límite de temperatura o de
potencia y apagarse. El regulador mide la placa NVIDIA (temperatura, uso y potencia, con NVML) y, cuando se acerca
al límite, mete pausas cortas entre cuadros: baja el ciclo de trabajo, y con él el calor y el consumo de la GPU y
del procesador (FFmpeg también espera). Cuando se enfría, vuelve de a poco a la velocidad máxima.

En una Mac no hay temperatura de la GPU a mano (sin permisos de administrador), pero macOS informa el "estado
térmico" del equipo (NSProcessInfo.thermalState: normal, elevado, alto, crítico), que es lo que usa el propio sistema
para bajar la velocidad. Con "alto" o "crítico" el regulador frena; con "elevado" no vuelve a acelerar.

Si igual se pasa (notebook muy cargada, ventiladores al máximo), hace una pausa de enfriamiento: deja de trabajar
del todo hasta que la placa baja varios grados (como mucho unos minutos) y sigue más despacio. Con el uso de la GPU no
frena (estar al 100 % es lo normal mientras renderiza); con la temperatura y la potencia sí.

También atiende la pausa a mano del trabajo (botón Pausar) y avisa si la notebook está a batería (va mucho más lenta).
Sin NVIDIA ni Mac solo atiende la pausa a mano. REENCUADRE_SIN_REGULADOR=1 apaga la regulación.
"""
import os
import sys
import time

TEMP_MAX = 80     # °C de la GPU (o 8 °C debajo del umbral en que la placa se frena sola, si es menor)
PAUSA_SOBRE = 6   # °C arriba del objetivo: pausa de enfriamiento
PAUSA_HASTA = 8   # °C abajo del objetivo: ahí termina la pausa
PAUSA_MAX = 240   # segundos que dura como mucho una pausa de enfriamiento
POT_MAX = 0.92    # fracción del límite de potencia de la placa
CICLO_MIN = 0.25  # como mucho la deja en el 25 % de la velocidad máxima
ESPERA_MAX = 6.0  # segundos de espera como mucho entre cuadro y cuadro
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
        """cancel: threading.Event del trabajo (si trae .pausa, también la pausa a mano). aviso(texto): para mostrar
        el estado mientras está en pausa."""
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
        self.t_obj = TEMP_MAX
        self.lim_pot = None
        self.pausado = 0.0
        self.t_med = 0.0
        self.t_fin = time.perf_counter()
        if not activo or os.environ.get("REENCUADRE_SIN_REGULADOR") == "1":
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
        return self.temp is not None and self.temp >= self.t_obj + PAUSA_SOBRE

    def _frio(self):
        if self.mac is not None:
            return self.estado_mac is not None and self.estado_mac <= 1
        return self.temp is not None and self.temp <= self.t_obj - PAUSA_HASTA

    def _enfriar(self):
        """Pausa de enfriamiento: no trabaja hasta que la placa baja varios grados (o pasan PAUSA_MAX segundos)."""
        t0 = time.perf_counter()
        self.n_pausas += 1
        while not self._cancelado() and time.perf_counter() - t0 < PAUSA_MAX:
            self._medir(solo_leer=True)
            if self._frio():
                break
            if self.mac is not None:
                self.enfriando = "Mac %s" % ESTADOS_MAC[max(0, min(3, self.estado_mac or 0))]
            else:
                self.enfriando = "%s °C → %d °C" % (self.temp if self.temp is not None else "?", self.t_obj - PAUSA_HASTA)
            self._avisar("Pausa para enfriar la %s: %s · %d s" % ("Mac" if self.mac is not None else "GPU", self.enfriando,
                                                                     time.perf_counter() - t0))
            time.sleep(2.0)
        self.enfriando = None
        self.ciclo = min(self.ciclo, 0.6)  # sigue más despacio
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
        if e >= 3:
            self.ciclo *= 0.75                     # crítico: frena fuerte
        elif e == 2:
            self.ciclo *= 0.9                      # alto: frena
        elif e == 0:
            self.ciclo = min(1.0, self.ciclo * 1.05 + 0.01)  # normal: vuelve a acelerar de a poco
        self.ciclo = max(CICLO_MIN, min(1.0, self.ciclo))  # elevado (1): se queda donde está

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
        pot_alta = bool(self.pot and self.lim_pot and self.pot >= POT_MAX * self.lim_pot)
        if self.temp >= self.t_obj + 3:
            self.ciclo *= 0.85                     # se pasó: frena fuerte
        elif self.temp >= self.t_obj or pot_alta:
            self.ciclo *= 0.95                     # en el límite: frena un poco
        elif self.temp <= self.t_obj - 4:
            self.ciclo = min(1.0, self.ciclo * 1.05 + 0.01)  # con margen: vuelve a acelerar de a poco
        self.ciclo = max(CICLO_MIN, min(1.0, self.ciclo))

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
                self.pausado += e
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
        t = "GPU %d °C · %d %%" % (self.temp, self.uso)
        if self.ciclo < 0.99:
            t += " · regulando al %d %%" % round(100 * self.ciclo)
        return t + pausas + bat

    def resumen(self):
        if self.mac is not None:
            return {"mac": True, "pausado_s": round(self.pausado, 1), "ciclo_final": round(self.ciclo, 2), "pausas": self.n_pausas}
        if self.nv is None:
            return None
        return {"temp_obj": self.t_obj, "pausado_s": round(self.pausado, 1), "ciclo_final": round(self.ciclo, 2),
                "pausas": self.n_pausas}
