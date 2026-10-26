#!/usr/bin/env bash
# Rebuilds assets/img from ref/source.png. Coordinates are source pixels. Run from anywhere.
set -euo pipefail
cd "$(dirname "$0")"
S=ref/source.png R=assets/raw
mkdir -p "$R" assets/img
c() { magick $S -crop "$2" +repage "$R/$1.png"; }
c avatar 40x40+47+92; c swimmer 120x119+56+427; c tshirt-man 120x119+201+427
c goggles-zone3 120x120+410+326; c goggles-bigframe 120x120+560+326
c goggles-blue 120x120+410+546; c goggles-mirror 120x120+560+546
# Paint over the heart and price tag baked into the goggle shots; the real components sit there.
for g in goggles-zone3 goggles-bigframe goggles-blue goggles-mirror; do
  col=$(magick "$R/$g.png" -crop 4x4+10+10 +repage -scale 1x1! -format '%[pixel:p{0,0}]' info:)
  magick "$R/$g.png" -fill "$col" -draw "rectangle 88,0 119,32" -draw "rectangle 0,86 80,119" -resize 300% -unsharp 0x1 "assets/img/$g.png"
done
for f in swimmer tshirt-man avatar; do magick "$R/$f.png" -resize 300% -unsharp 0x1 "assets/img/$f.png"; done
magick $S -crop 84x110+246+255 +repage -fuzz 22% -fill none -draw "alpha 0,0 floodfill" -draw "alpha 83,0 floodfill" -draw "alpha 0,109 floodfill" -draw "alpha 83,60 floodfill" -resize 300% assets/img/shorts.png
magick $S -crop 22x20+607+159 +repage -fuzz 12% -fill none -draw "alpha 0,0 floodfill" -draw "alpha 21,19 floodfill" -draw "alpha 21,0 floodfill" -draw "alpha 0,19 floodfill" -resize 400% assets/img/men-tee.png
cat_icon() { magick $S -crop "28x28+$2+$3" +repage -fuzz 10% -fill none -draw "alpha 0,0 floodfill" -draw "alpha 27,0 floodfill" -draw "alpha 0,27 floodfill" -draw "alpha 27,27 floodfill" -resize 400% "assets/img/$1.png"; }
cat_icon cat-goggles 413 247; cat_icon cat-tshirt 482 251; cat_icon cat-trunks 552 251; cat_icon cat-bag 621 251
magick $S -crop 16x30+688+251 +repage -fuzz 10% -fill none -draw "alpha 0,0 floodfill" -draw "alpha 0,29 floodfill" -resize 400% assets/img/cat-kick.png
