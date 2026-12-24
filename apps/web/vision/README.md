# Modelo de conteo

- **Modelo:** RF-DETR Nano, de Roboflow, con sus pesos entrenados en COCO. Usa la clase "cow".
- **Licencia:** Apache 2.0, código y pesos ([detalle por tamaño](https://roboflow.com/model-licenses/rf-detr), [texto](https://www.apache.org/licenses/LICENSE-2.0)).
- **Cambios:** exportado a ONNX y comprimido a enteros de 8 bits con `tools/vision/export.py`.
- **SHA-256:** `073b3ce43db48bd89c6962a9ccf9baa0c61a0b18e70d093d128d2b6f03f89167`
- **Precisión en videos de dron:** sin medir. COCO trae sobre todo fotos tomadas desde el suelo.

`model.json` dice qué archivo usar, el lado de la imagen (384), la posición de la clase (21) y el puntaje mínimo (0,3). Sin `model.json`, la pantalla avisa que el conteo automático no está instalado y se cuenta tocando.
