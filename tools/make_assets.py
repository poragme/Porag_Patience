#!/usr/bin/env python3
"""Generate sound WAVs and the app icon for Porag Patience (pure stdlib + Pillow)."""
import math, os, struct, wave

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SND = os.path.join(ROOT, "assets", "sounds")
os.makedirs(SND, exist_ok=True)
SR = 22050

def tone(freq_fn, dur, vol=0.5, shape="sine"):
    n = int(SR * dur)
    frames = bytearray()
    for i in range(n):
        t = i / SR
        f = freq_fn(t)
        ph = 2 * math.pi * f * t
        if shape == "sine":
            v = math.sin(ph)
        elif shape == "square":
            v = 0.6 if math.sin(ph) >= 0 else -0.6
        else:  # saw
            v = 2 * ((f * t) % 1.0) - 1
        env = 1.0 - (i / n) * 0.7
        s = int(max(-1, min(1, v * vol * env)) * 32767)
        frames += struct.pack("<h", s)
    return bytes(frames)

def seq(notes, note_dur=0.11, vol=0.5):
    frames = bytearray()
    for f in notes:
        frames += tone(lambda t, f=f: f, note_dur, vol)
    return bytes(frames)

def write_wav(name, pcm):
    with wave.open(os.path.join(SND, name), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(pcm)
    print("sound:", name, len(pcm) // 2, "samples")

write_wav("jump.wav", tone(lambda t: 300 + 900 * t, 0.14, 0.45, "square"))
write_wav("spring.wav", tone(lambda t: 200 + 1600 * t, 0.18, 0.45, "square"))
write_wav("death.wav", tone(lambda t: 420 - 1100 * t, 0.32, 0.5, "saw"))
write_wav("checkpoint.wav", seq([659, 880], 0.09, 0.45))
write_wav("key.wav", seq([1175, 1568], 0.08, 0.45))
write_wav("win.wav", seq([523, 659, 784, 1047], 0.12, 0.5))
write_wav("click.wav", tone(lambda t: 700, 0.05, 0.35, "square"))
write_wav("unlock.wav", seq([392, 523, 659], 0.09, 0.45))

# ---- Icon (Pillow): kid + glowing door on a deep-blue rounded square ----
from PIL import Image, ImageDraw, ImageFilter

S = 512
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# background rounded square with vertical gradient
bg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
bd = ImageDraw.Draw(bg)
for y in range(S):
    c = (18 + y // 14, 26 + y // 16, 52 + y // 10, 255)
    bd.line([(0, y), (S, y)], fill=c)
mask = Image.new("L", (S, S), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([8, 8, S - 8, S - 8], radius=92, fill=255)
img.paste(bg, (0, 0), mask)
d = ImageDraw.Draw(img)
# ground
d.rounded_rectangle([8, 408, S - 8, S - 8], radius=60, fill=(46, 96, 58, 255))
d.rectangle([8, 408, S - 8, 470], fill=(46, 96, 58, 255))
# door glow
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.rounded_rectangle([318, 128, 452, 414], radius=26, fill=(255, 205, 80, 130))
glow = glow.filter(ImageFilter.GaussianBlur(26))
img.alpha_composite(glow)
d = ImageDraw.Draw(img)
# door
d.rounded_rectangle([330, 140, 440, 412], radius=18, fill=(146, 92, 40, 255), outline=(255, 214, 100, 255), width=8)
d.ellipse([408, 268, 428, 288], fill=(255, 224, 130, 255))
# kid: legs, body, head, cap
d.rectangle([128, 330, 152, 392], fill=(38, 52, 96, 255))   # leg L
d.rectangle([168, 330, 192, 392], fill=(38, 52, 96, 255))   # leg R
d.rectangle([120, 388, 156, 404], fill=(30, 30, 34, 255))   # shoe L
d.rectangle([164, 388, 200, 404], fill=(30, 30, 34, 255))   # shoe R
d.rounded_rectangle([118, 238, 202, 340], radius=16, fill=(226, 64, 64, 255))  # shirt
d.rectangle([96, 250, 122, 316], fill=(226, 64, 64, 255))   # arm L
d.rectangle([198, 250, 224, 316], fill=(226, 64, 64, 255))  # arm R
d.ellipse([124, 140, 196, 216], fill=(244, 194, 148, 255))  # head
d.pieslice([118, 118, 202, 196], start=180, end=360, fill=(32, 120, 200, 255))  # cap
d.rectangle([196, 148, 228, 162], fill=(32, 120, 200, 255))  # cap brim
d.ellipse([142, 172, 152, 184], fill=(30, 30, 34, 255))     # eye L
d.ellipse([168, 172, 178, 184], fill=(30, 30, 34, 255))     # eye R
img.save(os.path.join(ROOT, "assets", "icon.png"))
img.resize((192, 192)).save(os.path.join(ROOT, "assets", "icon-192.png"))
print("icon written")
