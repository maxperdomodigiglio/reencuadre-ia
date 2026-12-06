"""Motor de Retimorph (antes Reencuadre IA)."""
import os

# Mac con chip Apple: lo que PyTorch todavía no tenga en la GPU (MPS) corre en el procesador en vez de fallar.
# Tiene que estar antes de importar torch.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
