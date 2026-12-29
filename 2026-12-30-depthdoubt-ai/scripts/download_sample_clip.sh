#!/usr/bin/env bash
# Re-create the bundled CC0 sample clip. The committed file is public/sample/dashcam.webm.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p /tmp/dashcam "$ROOT/public/sample"
curl -L --fail --retry 4 -A "DepthDoubtResearch/1.0" \
  -o /tmp/dashcam/dashcam.ogv \
  "https://upload.wikimedia.org/wikipedia/commons/e/eb/Dashcam_recording_example_-_Panorama_II_BlackBox_Dashcam_daylight.mp4.ogv"
ffmpeg -y -ss 42 -t 12 -i /tmp/dashcam/dashcam.ogv -an -vf "scale=960:540" \
  -c:v libvpx-vp9 -b:v 800k -row-mt 1 "$ROOT/public/sample/dashcam.webm"
echo "Wrote $ROOT/public/sample/dashcam.webm (CC0, Fernost / Wikimedia Commons)"
