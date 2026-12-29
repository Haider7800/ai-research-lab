#!/usr/bin/env bash
# Download the KITTI object-detection training split (images, labels, calib).
# License: CC BY-NC-SA 3.0 — academic / non-commercial. Do not commit the images.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/data/kitti"
mkdir -p "$DEST" /tmp/kitti-dl
cd /tmp/kitti-dl
fetch() {
  local url="$1" out="$2"
  if [[ ! -f "$out" ]]; then
    curl -L --fail --retry 4 --retry-delay 4 -o "$out" "$url"
  fi
}
fetch https://s3.eu-central-1.amazonaws.com/avg-kitti/data_object_label_2.zip data_object_label_2.zip
fetch https://s3.eu-central-1.amazonaws.com/avg-kitti/data_object_calib.zip data_object_calib.zip
fetch https://s3.eu-central-1.amazonaws.com/avg-kitti/data_object_image_2.zip data_object_image_2.zip
unzip -q -o data_object_label_2.zip -d "$DEST"
unzip -q -o data_object_calib.zip -d "$DEST"
unzip -q -o data_object_image_2.zip -d "$DEST"
echo "KITTI ready under $DEST"
echo "Cite: Geiger, Lenz, Urtasun, Are we ready for Autonomous Driving? CVPR 2012."
echo "https://www.cvlibs.net/datasets/kitti/"
