"""Re-record the DeWEB clip only - the first pass caught the gateway's loading spinner, not the
real site (confirmed via probe screenshots that the real page actually renders within ~1s; that
recording was just an unlucky slow/stalled load). This time wait for real content explicitly
before proceeding, so a flaky load can't end up in the final cut."""
import asyncio
from playwright.async_api import async_playwright

VIEWPORT = {"width": 1920, "height": 1080}


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="chrome", headless=True)
        ctx = await browser.new_context(viewport=VIEWPORT, record_video_dir="footage2", record_video_size=VIEWPORT)
        page = await ctx.new_page()
        await page.goto("https://6-2-272.tapekit.org/", wait_until="load", timeout=45000)
        await page.wait_for_selector("text=Cheaper circuits", timeout=20000)
        await asyncio.sleep(1.8)
        for y in (200, 300, 250):
            await page.mouse.wheel(0, y)
            await asyncio.sleep(1.1)
        await asyncio.sleep(1.2)
        await ctx.close()
        await browser.close()
        print("deweb2: done")

asyncio.run(main())
