"""Bluut.app から手動更新用 ZIP を作る。公開は手動。"""

import json
import plistlib
import re
import subprocess
import tempfile
from pathlib import Path


OUT = Path(__file__).resolve().parents[3] / "out/mac"
ZIP = "Bluut-mac-arm64.zip"
DEVELOPER_ID = (
    'identifier "io.github.tomy5.bluut" and anchor apple generic '
    'and certificate 1[field.1.2.840.113635.100.6.2.6] exists '
    'and certificate leaf[field.1.2.840.113635.100.6.1.13] exists'
)


def verify(app):
    # 通常の署名検証だけでは ad hoc 署名も通る。署名者とチケットを別に検査する。
    subprocess.run(["codesign", "--verify", "--deep", "--strict", app], check=True)
    contents = app / "Contents"
    subprocess.run(["lipo", contents / "MacOS/Bluut", "-verify_arch", "arm64"], check=True)
    info = plistlib.loads((contents / "Info.plist").read_bytes())
    version = info["CFBundleShortVersionString"]
    package = json.loads((contents / "Resources/app/package.json").read_text())
    if info["CFBundleIdentifier"] != "io.github.tomy5.bluut" or package.get("bluutTarget") != "mac":
        raise SystemExit("Bluut の Mac 版が必要です。")
    if package.get("bluutSigned") is True:
        if subprocess.run(["codesign", "--verify", "-R=" + DEVELOPER_ID, app]).returncode:
            raise SystemExit("Bluut の Developer ID Application 署名が必要です。")
        subprocess.run(["xcrun", "stapler", "validate", app], check=True)
        subprocess.run(["spctl", "--assess", "--type", "execute", app], check=True)
    else:
        print("アドホック署名のローカル検証用です。公証は受けていません。")
    if not re.fullmatch(r"(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}", version):
        raise SystemExit("バージョンは X.Y.Z の形式で指定してください。")
    if version != info["CFBundleVersion"] or version != package["version"]:
        raise SystemExit("アプリ内のバージョンが一致しません。")
    return version


def main():
    app = OUT / "build.noindex/Bluut.app"
    if not app.is_dir() or app.is_symlink():
        raise SystemExit(f"配布対象のアプリがありません: {app}")
    version = verify(app)
    with tempfile.TemporaryDirectory(dir=app.parent) as temp:
        work = Path(temp)
        archive = work / ZIP
        subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc", "--keepParent", app, archive], check=True)
        # 配布する ZIP から復元したときも署名とチケットが残っていることを確かめる。
        subprocess.run(["ditto", "-x", "-k", archive, work], check=True)
        if verify(work / app.name) != version:
            raise SystemExit("圧縮中にバージョンが変わりました。")
        archive.replace(OUT / ZIP)
    print(OUT / ZIP)


if __name__ == "__main__":
    main()
