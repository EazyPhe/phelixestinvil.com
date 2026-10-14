"""Reproducible GNU AGPL corresponding source archive. Python standard library only."""
from pathlib import Path
import sys, zipfile
root=Path(__file__).resolve().parent
output=Path(sys.argv[1]).resolve()
allowed={'src','tests'}
files=[file for file in root.rglob('*') if file.is_file() and ('node_modules' not in file.parts) and (file.parent==root or file.relative_to(root).parts[0] in allowed)]
with zipfile.ZipFile(output,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as archive:
    for file in sorted(files):
        if file.suffix in {'.log','.zip'}:continue
        info=zipfile.ZipInfo('mane-slice-demo/'+file.relative_to(root).as_posix(),date_time=(2026,10,14,0,0,0))
        info.compress_type=zipfile.ZIP_DEFLATED
        info.external_attr=0o100644 << 16
        archive.writestr(info,file.read_bytes())
print(f'Corresponding source archive: {output.name} ({len(files)} source files).')
