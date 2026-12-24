"""Prepara el modelo de conteo para el navegador: baja los pesos, exporta a ONNX y comprime a int8.

Uso, con Python 3.10 o más y en un entorno propio:
    pip install "rfdetr[onnx]==1.14.0" onnxruntime==1.32.0
    python tools/vision/export.py CARPETA [PESOS_ENTRENADOS.pth]

Deja CARPETA/model-int8.onnx. Copiarlo a apps/web/vision y actualizar model.json y su README.
"""

import sys
import urllib.request
from pathlib import Path

from onnxruntime.quantization import QuantType, quantize_dynamic
from rfdetr import RFDETRNano

WEIGHTS = "https://storage.googleapis.com/rfdetr/nano_coco/checkpoint_best_regular.pth"

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
weights = Path(sys.argv[2]) if len(sys.argv) > 2 else out / "nano-coco.pth"
if not weights.exists():
    urllib.request.urlretrieve(WEIGHTS, weights)
model = RFDETRNano(pretrain_weights=str(weights), device="cpu")
full = model.export(output_dir=str(out))
quantize_dynamic(
    str(full),
    str(out / "model-int8.onnx"),
    weight_type=QuantType.QUInt8,
    op_types_to_quantize=["MatMul"],
)
print(out / "model-int8.onnx")
