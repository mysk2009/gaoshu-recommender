# -*- mode: python ; coding: utf-8 -*-
import glob
import os

from PyInstaller.utils.hooks import collect_all
from PyInstaller.utils.hooks import collect_submodules


ROOT = os.path.abspath(os.getcwd())
MANIFEST = os.environ.get("GAOSHU_MAC_MANIFEST", "")
ICON = os.environ.get("GAOSHU_MAC_ICON", "")
if not MANIFEST or not os.path.isfile(MANIFEST):
    raise SystemExit("GAOSHU_MAC_MANIFEST is missing: %s" % MANIFEST)

datas = [
    (os.path.join(ROOT, "web", "dist"), "web/dist"),
    (os.path.join(ROOT, "data", "knowledge_points.json"), "data"),
    (os.path.join(ROOT, "data", "questions.db"), "data"),
    (os.path.join(ROOT, "data", "questions.csv"), "data"),
    (os.path.join(ROOT, "data", "qbank_official.json"), "data"),
    (os.path.join(ROOT, "data", "qbank_version.json"), "data"),
    (os.path.join(ROOT, "data", "kp_aliases.json"), "data"),
    (os.path.join(ROOT, "data", "images"), "data/images"),
    (os.path.join(ROOT, "update_config.json"), "."),
    (MANIFEST, "runtime"),
]
datas += [(path, "runtime/app") for path in glob.glob(os.path.join(ROOT, "app", "*.py"))]

binaries = []
hiddenimports = [
    "multipart",
    "pymupdf",
    "onnxruntime.capi._pybind_state",
    "uvicorn.logging",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan.on",
    "bottle",
    "sqlite3",
    "_sqlite3",
    "csv",
    "zipfile",
    "xml.etree.ElementTree",
    "PIL.Image",
    "PIL.ImageOps",
    "PIL.ImageDraw",
]
hiddenimports += collect_submodules("uvicorn")
hiddenimports += collect_submodules("openpyxl")
hiddenimports += collect_submodules("fastapi")
hiddenimports += collect_submodules("starlette")
hiddenimports += collect_submodules("pydantic")
hiddenimports += collect_submodules("requests")

for package in (
    "sympy",
    "rapidocr_onnxruntime",
    "rapid_layout",
    "onnxruntime",
    "cv2",
    "pyclipper",
    "shapely",
    "webview",
    "pymupdf",
):
    collected_datas, collected_binaries, collected_imports = collect_all(package)
    datas += collected_datas
    binaries += collected_binaries
    hiddenimports += collected_imports

a = Analysis(
    [os.path.join(ROOT, "launcher_gui.py")],
    pathex=[ROOT],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "torch",
        "torchvision",
        "torchaudio",
        "tensorboard",
        "safetensors",
        "pythonnet",
        "clr",
        "clr_loader",
        "pymupdf4llm",
        "pymupdf_layout",
        "transformers",
        "sklearn",
        "boto3",
        "botocore",
        "av",
        "tokenizers",
        "hf_xet",
        "pandas",
        "matplotlib",
    ],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="GaoshuTiku",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=ICON or None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name="GaoshuTiku",
)
app = BUNDLE(
    coll,
    name="GaoshuTiku.app",
    icon=ICON or None,
    bundle_identifier="com.gaoshutiku.desktop",
    info_plist={
        "CFBundleDisplayName": "大学数学学科题目推荐系统",
        "CFBundleName": "GaoshuTiku",
        "CFBundleShortVersionString": os.environ.get("GAOSHU_APP_VERSION", "2.0"),
        "CFBundleVersion": os.environ.get("GAOSHU_APP_VERSION", "2.0"),
        "LSMinimumSystemVersion": "11.0",
        "LSApplicationCategoryType": "public.app-category.education",
        "NSHighResolutionCapable": True,
    },
)
