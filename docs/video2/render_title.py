"""Render title.html?which=<hook|close> to an MP4, no audio (muxed later against the real narration
track). Usage: python render_title.py <which> <total_seconds> <fps> <out.mp4>"""
import asyncio, base64, json, pathlib, subprocess, sys, tempfile, urllib.request
import websockets

HERE = pathlib.Path(__file__).resolve().parent
WHICH, TOTAL, FPS, OUT = sys.argv[1], float(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
PORT = 9343
proc = subprocess.Popen(["chromium", "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--allow-file-access-from-files", f"--remote-debugging-port={PORT}", f"--user-data-dir={tempfile.mkdtemp(dir='/root/tmp')}",
    "--hide-scrollbars", "about:blank"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


async def main():
    for _ in range(160):
        try:
            tabs = json.load(urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json", timeout=2)); break
        except Exception:
            await asyncio.sleep(0.5)
    url = next(t["webSocketDebuggerUrl"] for t in tabs if t["type"] == "page")
    async with websockets.connect(url, max_size=100_000_000) as ws:
        n = 0

        async def send(m, **p):
            nonlocal n; n += 1; i = n
            await ws.send(json.dumps({"id": i, "method": m, "params": p}))
            while True:
                r = json.loads(await ws.recv())
                if r.get("id") == i:
                    return r.get("result", r)

        async def ev(e):
            return (await send("Runtime.evaluate", expression=e, returnByValue=True, awaitPromise=True)).get("result", {}).get("value")
        await send("Page.enable"); await send("Runtime.enable")
        await send("Emulation.setDeviceMetricsOverride", width=1920, height=1080, deviceScaleFactor=1, mobile=False)
        await send("Page.navigate", url=f"file://{HERE}/title.html?which={WHICH}&total={TOTAL}")
        for _ in range(80):
            if await ev("window.ready === true"):
                break
            await asyncio.sleep(0.25)
        else:
            raise SystemExit("page never became ready")
        total_frames = int(TOTAL * FPS)
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-f", "image2pipe", "-c:v", "mjpeg", "-i", "-",
               "-vf", "scale=in_range=pc:out_range=tv,format=yuv420p", "-c:v", "libx264", "-crf", "16", "-preset", "veryfast",
               "-tune", "animation", "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
               "-movflags", "+faststart", str(HERE / OUT)]
        enc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        for k in range(total_frames):
            await ev(f"setT({k / FPS})")
            shot = await send("Page.captureScreenshot", format="jpeg", quality=96)
            enc.stdin.write(base64.b64decode(shot["data"]))
        enc.stdin.close()
        if enc.wait() != 0:
            raise SystemExit("ffmpeg failed")
        print("done", OUT)

try:
    asyncio.run(main())
finally:
    proc.terminate()
