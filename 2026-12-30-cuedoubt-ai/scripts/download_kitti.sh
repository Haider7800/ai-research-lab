#!/usr/bin/env bash
# Download the KITTI 3D object training split (images, labels, calib).
# Files stay on disk only; they are not committed.
# License: CC BY-NC-SA 3.0 — https://www.cvlibs.net/datasets/kitti/
set -euo pipefail
HERE="$(cd "$(dirname "$0")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
DATA="${KITTI_ROOT:-$REPO/data/kitti}"
ZIPDIR="${KITTI_ZIPS:-$REPO/data/kitti_zips}"
mkdir -p "$DATA" "$ZIPDIR"
BASE="https://s3.eu-central-1.amazonaws.com/avg-kitti"
for f in data_object_label_2.zip data_object_calib.zip data_object_image_2.zip; do
  if [[ ! -f "$ZIPDIR/$f" ]]; then
    echo "Downloading $f"
    wget -c -O "$ZIPDIR/$f" "$BASE/$f"
  else
    echo "Already have $ZIPDIR/$f"
  fi
  echo "Extracting $f"
  unzip -q -o "$ZIPDIR/$f" -d "$DATA"
done
echo "KITTI ready at $DATA"
echo "images: $(ls "$DATA/training/image_2" | wc -l)  labels: $(ls "$DATA/training/label_2" | wc -l)"
