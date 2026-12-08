#!/bin/bash
# Build PoragPatience.apk with the manual aapt2 -> javac -> d8 -> zipalign -> apksigner pipeline.
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/android/app/src/main"
BUILD="$ROOT/android/build"
SDK="$HOME/android-sdk"
BT="$SDK/build-tools/34.0.0"
JAR="$SDK/platforms/android-34/android.jar"
export JAVA_HOME="$HOME/jdk17"
export PATH="$HOME/jdk17/bin:$PATH"
JAVAC="$HOME/jdk17/bin/javac"
KEYSTORE="$HOME/workspace/wallet-app-apk/porag-release-keystore.jks"
NOTES="$HOME/workspace/wallet-app-apk/BUILD_NOTES.md"

# Read the keystore password from Fuad's build notes (never printed).
STOREPASS="$(python3 -c "
import re
notes = open('$NOTES').read()
m = re.search(r'store/key password:\s*\x60([^\x60]+)\x60', notes)
print(m.group(1) if m else '', end='')
")"
if [ -z "$STOREPASS" ]; then echo "ERROR: could not read keystore password from notes"; exit 1; fi

rm -rf "$BUILD"
mkdir -p "$BUILD/classes" "$BUILD/dex"

echo "== aapt2 compile + link"
"$BT/aapt2" compile --dir "$APP/res" -o "$BUILD/res.zip"
"$BT/aapt2" link -o "$BUILD/unsigned.apk" -I "$JAR" \
  --manifest "$APP/AndroidManifest.xml" -A "$APP/assets" "$BUILD/res.zip"

echo "== javac"
"$JAVAC" -source 8 -target 8 -bootclasspath "$JAR" -d "$BUILD/classes" \
  "$APP/java/com/porag/patience/MainActivity.java"

echo "== d8"
"$BT/d8" --lib "$JAR" --output "$BUILD/dex" $(find "$BUILD/classes" -name '*.class')

echo "== add dex + align"
cd "$BUILD"
cp unsigned.apk withdex.apk
zip -q withdex.apk -j dex/classes.dex
"$BT/zipalign" -f 4 withdex.apk aligned.apk

echo "== sign"
"$BT/apksigner" sign --ks "$KEYSTORE" --ks-key-alias porag \
  --ks-pass "pass:$STOREPASS" --key-pass "pass:$STOREPASS" \
  --out "$ROOT/PoragPatience.apk" aligned.apk

echo "== verify"
"$BT/apksigner" verify --verbose "$ROOT/PoragPatience.apk" | head -4
ls -la "$ROOT/PoragPatience.apk"
unzip -l "$ROOT/PoragPatience.apk" | grep -E "assets/game|classes.dex" 
