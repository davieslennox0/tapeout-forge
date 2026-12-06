"""Real Playwright recording of forgeout.xyz/benchmarks.html: headline tiles -> row #9 -> row #3
(the two "too big for SAT, proved by structural certificate" circuits per results.md) -> continued
scroll. Saved as footage/benchmarks.webm. Run: python3 record_benchmarks.py"""
import asyncio
from playwright.async_api import async_playwright

VIEWPORT = {"width": 1920, "height": 1080}


async def human_scroll(page, target_selector, duration=1.2, extra_offset=0):
    box = await page.eval_on_selector(target_selector, "el => { const r = el.getBoundingClientRect(); return {top: r.top + window.scrollY}; }")
    start = await page.evaluate("window.scrollY")
    end = box["top"] - 90 + extra_offset
    steps = 24
    for i in range(steps + 1):
        p = i / steps
        ease = p * p * (3 - 2 * p)
        y = start + (end - start) * ease
        await page.evaluate(f"window.scrollTo(0, {y})")
        await asyncio.sleep(duration / steps)


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(channel="chrome", headless=True)
        ctx = await browser.new_context(viewport=VIEWPORT, record_video_dir="footage", record_video_size=VIEWPORT)
        page = await ctx.new_page()

        await page.goto("https://forgeout.xyz/benchmarks.html", wait_until="networkidle")
        await asyncio.sleep(1.0)  # bench_scale

        for stat_text in ("Improved", "Already optimal", "Best reduction", "Verified gas saved"):
            stat = page.locator("#headlineA >> text=" + stat_text).first
            try:
                box = await stat.bounding_box(timeout=2000)
                if box:
                    await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=12)
            except Exception:
                pass
            await asyncio.sleep(1.3)  # bench_headline

        row9 = page.locator("tr:has-text('5996')").first
        await human_scroll(page, "#tblA", duration=1.4, extra_offset=80)
        try:
            await row9.scroll_into_view_if_needed(timeout=3000)
            box = await row9.bounding_box(timeout=2000)
            if box:
                await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=10)
        except Exception:
            pass
        await asyncio.sleep(6.8)  # bench_nine

        row3 = page.locator("tr:has-text('3829')").first
        try:
            await row3.scroll_into_view_if_needed(timeout=3000)
            box = await row3.bounding_box(timeout=2000)
            if box:
                await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=10)
        except Exception:
            await page.mouse.wheel(0, 300)
        await asyncio.sleep(7.8)  # bench_cert

        await page.mouse.wheel(0, 300)
        await asyncio.sleep(1.5)
        await page.mouse.wheel(0, 250)
        await asyncio.sleep(1.2)

        await ctx.close()
        await browser.close()
        print("benchmarks: done")

asyncio.run(main())
