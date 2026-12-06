"""Real Playwright recordings of the DeWEB mirror and the GitHub repo. Saved as footage/deweb.webm
and footage/github.webm. Run: python3 record_deweb_github.py"""
import asyncio
from playwright.async_api import async_playwright

VIEWPORT = {"width": 1920, "height": 1080}


async def record_deweb(browser):
    ctx = await browser.new_context(viewport=VIEWPORT, record_video_dir="footage", record_video_size=VIEWPORT)
    page = await ctx.new_page()
    await page.goto("https://6-2-272.tapekit.org/", wait_until="load", timeout=45000)
    await asyncio.sleep(2.0)
    for y in (200, 300, 250):
        await page.mouse.wheel(0, y)
        await asyncio.sleep(1.1)
    await asyncio.sleep(1.0)
    await ctx.close()
    print("deweb: done")


async def record_github(browser):
    ctx = await browser.new_context(viewport=VIEWPORT, record_video_dir="footage", record_video_size=VIEWPORT)
    page = await ctx.new_page()
    await page.goto("https://github.com/davieslennox0/tapeout-forge", wait_until="networkidle", timeout=45000)
    await asyncio.sleep(1.5)
    await page.mouse.wheel(0, 350)
    await asyncio.sleep(1.4)
    await page.mouse.wheel(0, 400)
    await asyncio.sleep(1.4)
    # scroll to the LICENSE / about area so "Apache 2.0" is genuinely visible on screen
    license_link = page.locator("a:has-text('Apache-2.0')").first
    try:
        await license_link.scroll_into_view_if_needed(timeout=3000)
        box = await license_link.bounding_box(timeout=2000)
        if box:
            await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=10)
    except Exception:
        await page.mouse.wheel(0, 300)
    await asyncio.sleep(2.8)
    await ctx.close()
    print("github: done")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="chrome", headless=True)
        await record_deweb(browser)
        await record_github(browser)
        await browser.close()

asyncio.run(main())
