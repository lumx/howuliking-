"""Private single-slot PP-OCRv5 mobile English worker."""
from http.server import BaseHTTPRequestHandler, HTTPServer
from io import BytesIO
import os
import sys

import cv2
from PIL import Image, ImageDraw
import onnxruntime
from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR


def load_engine(device):
    if device not in ('cpu', 'cuda'):
        raise ValueError('Unknown OCR device')
    threads = int(os.getenv('OCR_INTRA_OP_THREADS', '2'))
    if threads not in (1, 2, 3):
        raise ValueError('OCR_INTRA_OP_THREADS must be between 1 and 3')
    cv2.setNumThreads(1)
    cuda = device == 'cuda'
    if cuda:
        onnxruntime.preload_dlls(directory='')
    engine = RapidOCR(params={
        'Det.ocr_version': OCRVersion.PPOCRV5, 'Det.model_type': ModelType.MOBILE,
        'Rec.ocr_version': OCRVersion.PPOCRV5, 'Rec.model_type': ModelType.MOBILE,
        'Rec.lang_type': LangRec.EN, 'Global.use_cls': False, 'Global.log_level': 'error',
        'EngineConfig.onnxruntime.intra_op_num_threads': threads,
        'EngineConfig.onnxruntime.inter_op_num_threads': 1,
        'EngineConfig.onnxruntime.use_cuda': cuda,
    })
    sample = Image.new('RGB', (220, 90), 'white')
    ImageDraw.Draw(sample).text((10, 10), 'sample', fill='black', font_size=34)
    if not engine(sample).txts:
        raise RuntimeError('OCR warm-up did not return text')
    primary = 'CUDAExecutionProvider' if cuda else 'CPUExecutionProvider'
    for stage in (engine.text_det, engine.text_rec):
        if stage.session.session.get_providers()[0] != primary:
            raise RuntimeError('OCR execution provider unavailable')
    return engine


class Handler(BaseHTTPRequestHandler):
    timeout = 4

    def log_message(self, *args):
        pass

    def reply(self, code, body=b''):
        self.send_response(code)
        self.send_header('Content-Type', 'text/plain; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(200 if self.path == '/ready' else 404)

    def do_POST(self):
        if self.path != '/v1/text':
            return self.reply(404)
        if self.headers.get_content_type() != 'image/jpeg':
            return self.reply(415)
        try:
            size = int(self.headers.get('Content-Length', 0))
            if not 0 < size <= 600 * 1024:
                return self.reply(413)
            data = self.rfile.read(size)
            if len(data) != size:
                return self.reply(400)
            with Image.open(BytesIO(data), formats=('JPEG',)) as picture:
                if max(picture.size) > 1440:
                    return self.reply(413)
                picture.load()
        except (ValueError, OSError, Image.DecompressionBombError):
            return self.reply(400)
        try:
            raw = '\n'.join(self.server.engine(picture).txts or ()).strip().encode('utf-8')
        except Exception:
            return self.reply(503)
        if len(raw) > 2048:
            return self.reply(422)
        self.reply(200, raw)


if __name__ == '__main__':
    engine = load_engine(os.getenv('OCR_DEVICE', 'cpu'))
    if '--prime' not in sys.argv:
        with HTTPServer(('0.0.0.0', 8090), Handler) as server:
            server.engine = engine
            server.serve_forever()
