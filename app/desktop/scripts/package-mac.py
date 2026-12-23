"""Apple Silicon 用。BLUUT_SIGN_IDENTITY を指定した場合だけ Developer ID で署名する。"""

import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import tempfile
from pathlib import Path


DESKTOP = Path(__file__).resolve().parents[1]
ROOT = DESKTOP.parent.parent
WEB = ROOT / "app/web/dist"
# 展開したアプリを Spotlight の起動候補に含めない。
OUT = ROOT / "out/mac/build.noindex"
APP_ID = "io.github.tomy5.bluut"
BOOK_ID = APP_ID + ".book"


def run(*args):
    subprocess.run(args, check=True)


def icon(source, target, work, small=None):
    iconset = work / (target.stem + ".iconset")
    iconset.mkdir()
    for size in (16, 32, 128, 256, 512):
        for scale, suffix in ((1, ""), (2, "@2x")):
            name = f"icon_{size}x{size}{suffix}.png"
            if size * scale == 16 and small is not None:
                shutil.copyfile(small, iconset / name)
            else:
                run("sips", "-Z", str(size * scale), source, "--out", iconset / name)
    run("iconutil", "-c", "icns", iconset, "-o", target)


def document_types(info, book_icon):
    # 他社形式は既定のアプリを優先し、「このアプリケーションで開く」の候補にする。
    formats = [
        (BOOK_ID, "bluut", "Bluut Workbook"),
        ("public.comma-separated-values-text", "csv", "CSV"),
        ("public.tab-separated-values-text", "tsv", "TSV"),
        ("com.microsoft.excel.xls", "xls", "Excel Workbook"),
        ("org.openxmlformats.spreadsheetml.sheet", "xlsx", "Excel Workbook"),
        ("org.openxmlformats.spreadsheetml.sheet.macroenabled", "xlsm", "Excel Macro-Enabled Workbook"),
    ]
    docs = []
    imports = []
    for uti, ext, title in formats:
        doc = dict(CFBundleTypeName=title, CFBundleTypeExtensions=[ext],
                   LSItemContentTypes=[uti], LSHandlerRank="Alternate",
                   CFBundleTypeRole="Viewer" if ext in ("xls", "xlsm") else "Editor")
        declaration = dict(UTTypeIdentifier=uti, UTTypeDescription=title,
                           UTTypeConformsTo=["public.data"],
                           UTTypeTagSpecification={"public.filename-extension": [ext]})
        if ext == "bluut":
            doc.update(LSHandlerRank="Owner", CFBundleTypeIconFile=book_icon)
            declaration.update(UTTypeIconFile=book_icon)
            info["UTExportedTypeDeclarations"] = [declaration]
        elif not uti.startswith("public."):
            imports.append(declaration)
        docs.append(doc)
    info["CFBundleDocumentTypes"] = docs
    info["UTImportedTypeDeclarations"] = imports


def rename_bundle(bundle, identifier, version, book_icon=None):
    contents = bundle / "Contents"
    plist = contents / "Info.plist"
    info = plistlib.loads(plist.read_bytes())
    name = bundle.stem.replace("Electron", "Bluut", 1)
    executable = contents / "MacOS" / bundle.stem
    executable.rename(executable.with_name(name))
    info.update(CFBundleName=name, CFBundleDisplayName=name, CFBundleExecutable=name,
                CFBundleIdentifier=identifier, CFBundleVersion=version,
                CFBundleShortVersionString=version)
    if identifier == APP_ID:
        info.pop("ElectronAsarIntegrity", None)
        info.update(CFBundleIconFile="Bluut.icns", LSApplicationCategoryType="public.app-category.productivity")
        document_types(info, book_icon)
    plist.write_bytes(plistlib.dumps(info))
    return bundle.rename(bundle.with_name(name + ".app"))


def sign(app, work):
    identity = os.environ.get("BLUUT_SIGN_IDENTITY")
    if identity is None:
        run("codesign", "--force", "--deep", "--sign", "-", app)
    else:
        if not identity.startswith("Developer ID Application: "):
            raise SystemExit("BLUUT_SIGN_IDENTITY には Developer ID Application の証明書名を指定してください。")
        options = ["codesign", "--force", "--sign", identity, "--timestamp", "--options", "runtime"]
        jit = work / "jit.plist"
        jit.write_bytes(plistlib.dumps({"com.apple.security.cs.allow-jit": True}))
        # Electron 45 のフレームワーク内の dylib、クラッシュ処理、Squirrel の
        # ShipIt も先に署名する。実行ファイル本体は各バンドルと一緒に署名する。
        frameworks = app / "Contents/Frameworks"
        targets = []
        for path in frameworks.rglob("*"):
            if path.is_symlink():
                continue
            if path.suffix in (".framework", ".app", ".xpc"):
                targets.append(path)
            elif path.suffix in (".dylib", ".node") or path.name in (
                "ShipIt", "chrome_crashpad_handler", "app_shim_loader",
            ):
                targets.append(path)
        for target in sorted(targets, key=lambda path: -len(path.parts)) + [app]:
            # V8 を使うメイン、ユーティリティ、レンダラーに限って JIT を許可。
            if target == app or target.name in ("Bluut Helper.app", "Bluut Helper (Renderer).app"):
                run(*options, "--entitlements", jit, target)
            else:
                run(*options, target)
    run("codesign", "--verify", "--deep", "--strict", app)


def build(work, dist):
    bundle = work / "Electron.app"
    run("ditto", dist / bundle.name, bundle)
    contents = bundle / "Contents"
    resources = contents / "Resources"
    (resources / "default_app.asar").unlink()
    (resources / "electron.icns").unlink()
    application = resources / "app"
    application.mkdir()
    package = json.loads((DESKTOP / "package.json").read_text())
    for name in package["files"]:
        (application / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(DESKTOP / name, application / name)
    run("node", DESKTOP / "scripts/prepare-help.cjs")
    shutil.copytree(ROOT / "out/desktop-help", resources / "help")
    shutil.copytree(WEB, application / "web", ignore=shutil.ignore_patterns("sw.js", "docs", "images"))
    for name in ("LICENSE", "NOTICE"):
        shutil.copyfile(ROOT / name, resources / name)
    shutil.copyfile(dist / "LICENSE", resources / "LICENSE.electron.txt")
    shutil.copyfile(dist / "LICENSES.chromium.html", resources / "LICENSES.chromium.html")
    icon(WEB / "icon-512.png", resources / "Bluut.icns", work, DESKTOP / "icon-16.png")
    # Finder が同名の古い書類アイコンを使い続けないよう、絵が変わるときだけ名前を変える。
    source = WEB / "file-icon-512.png"
    book_icon = "BluutBook-" + hashlib.sha256(source.read_bytes()).hexdigest()[:12] + ".icns"
    icon(source, resources / book_icon, work)

    version = json.loads((ROOT / "app/web/package.json").read_text())["version"]
    manifest = application / "package.json"
    package["version"] = version
    package["bluutTarget"] = "mac"
    if "BLUUT_SIGN_IDENTITY" in os.environ:
        package["bluutSigned"] = True
    manifest.write_text(json.dumps(package))
    # Chromium はメイン実行ファイル名から各 Helper のパスを組み立てる。
    for helper in sorted((contents / "Frameworks").glob("Electron Helper*.app")):
        role = helper.stem.partition("(")[2].rstrip(")").lower()
        helper_id = APP_ID + ".helper" + ("." + role if role else "")
        rename_bundle(helper, helper_id, version)
    app = rename_bundle(bundle, APP_ID, version, book_icon)
    sign(app, work)
    return app


def main():
    dist = DESKTOP / "node_modules/electron/dist"
    run("lipo", dist / "Electron.app/Contents/MacOS/Electron", "-verify_arch", "arm64")
    if not (WEB / "index.html").is_file() or not (WEB / "licenses.txt").is_file():
        raise SystemExit("app/web で npm run build を実行してください。")
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        work = Path(temp)
        app = build(work, dist)
        target = OUT / app.name
        # 署名検証まで成功したときだけ前回の出力を差し替える。
        previous = work / "previous.app"
        if target.exists():
            target.rename(previous)
        try:
            app.rename(target)
        except OSError:
            if previous.exists():
                previous.rename(target)
            raise
        print(target)


if __name__ == "__main__":
    main()
