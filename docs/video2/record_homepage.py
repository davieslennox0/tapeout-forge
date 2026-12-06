"""Real Playwright recording of forgeout.xyz: hero -> #how -> #optimizer (default majority-of-three
expression, click Optimize) -> fast scroll past #checked/#registry -> #silicon (real CI link, real
click-through, back) -> #limits. One continuous page/context, saved as footage/homepage.webm.
Run: python3 record_homepage.py
"""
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

        await page.goto("https://forgeout.xyz/", wait_until="networkidle")
        await asyncio.sleep(3.2)  # hero, site_intro + site_what

        await human_scroll(page, "#how", duration=1.8)
        await asyncio.sleep(3.8)  # how3

        await human_scroll(page, "#optimizer", duration=1.6)
        await asyncio.sleep(0.8)

        obj = page.locator("#obj")
        await obj.scroll_into_view_if_needed()
        await obj.select_option("area")
        await asyncio.sleep(0.8)

        inp = page.locator("#input")
        await inp.click()
        await asyncio.sleep(1.4)  # opt_pick: linger on the pre-filled majority-of-three expression

        btn = page.locator("#run")
        await btn.scroll_into_view_if_needed()
        await btn.hover()
        await asyncio.sleep(0.7)
        await btn.click()
        await asyncio.sleep(0.8)

        await human_scroll(page, "#out", duration=1.2, extra_offset=30)
        await asyncio.sleep(3.0)  # opt_run settles

        badge = page.locator("#out >> text=Equivalent").first
        try:
            await badge.hover(timeout=2000)
        except Exception:
            pass
        await asyncio.sleep(4.2)  # opt_verify

        # fast scroll through #checked/#registry - no narration here, just visual continuity
        await page.mouse.wheel(0, 500)
        await asyncio.sleep(0.8)
        await page.mouse.wheel(0, 600)
        await asyncio.sleep(0.8)
        await page.mouse.wheel(0, 500)
        await asyncio.sleep(0.6)

        await human_scroll(page, "#silicon", duration=1.5)
        await asyncio.sleep(2.2)  # sil_lede

        precheck = page.locator("#silicon >> text=15/15 Tiny Tapeout precheck").first
        try:
            await precheck.scroll_into_view_if_needed(timeout=2000)
            box = await precheck.bounding_box(timeout=2000)
            if box:
                await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=10)
        except Exception:
            pass
        await asyncio.sleep(4.8)  # sil_precheck

        # neutralize target="_blank" so the real click-through stays in the SAME recorded page
        link = page.locator("#silicon >> text=See run 40386501894").first
        await link.scroll_into_view_if_needed()
        await page.evaluate(
            """() => {
                const a = [...document.querySelectorAll('#silicon a')].find(x => x.textContent.includes('See run 40386501894'));
                if (a) a.removeAttribute('target');
            }"""
        )
        await link.hover()
        await asyncio.sleep(0.7)
        await link.click()
        await page.wait_for_load_state("networkidle", timeout=20000)
        await asyncio.sleep(3.0)  # sil_cilink: real GitHub Actions run page on screen

        await page.go_back(wait_until="networkidle")
        await page.evaluate("window.scrollTo(0, document.querySelector('#silicon').getBoundingClientRect().top + window.scrollY - 90)")
        await asyncio.sleep(1.0)

        await human_scroll(page, "#limits", duration=1.6)
        await asyncio.sleep(4.4)  # sil_honest

        await ctx.close()
        await browser.close()
        print("homepage: done")

asyncio.run(main())
