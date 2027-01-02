"""Exercise the built app on port 7860 using the locally installed Playwright Chromium."""
import re
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

BASE = 'http://127.0.0.1:7860'
PANTS = '黑色直筒裤'
SWEATER = '燕麦色羊绒毛衣'
OUT = Path('eval/.cache')
OUT.mkdir(exist_ok=True)


def wardrobe(page, seed=False):
    return page.evaluate("""seed => new Promise((resolve, reject) => {
        const req = indexedDB.open('maxwear_capsule_hub_v1')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
            const db = req.result
            const tx = db.transaction('garments', seed ? 'readwrite' : 'readonly')
            const store = tx.objectStore('garments'), all = store.getAll()
            all.onsuccess = () => {
                if (seed) store.put({...all.result[0], priceCny:489,
                    confidence:{color:0.9,length:0.65,fit:0.6,texture:0.55,thickness:0.5}})
            }
            tx.onabort = () => reject(tx.error)
            tx.oncomplete = () => {db.close(); resolve(all.result)}
        }
    })""", seed)


def start(browser, width, height):
    ctx = browser.new_context(viewport=dict(width=width, height=height), service_workers='allow')
    ctx.on('request', lambda r: cdn.append(r.url) if 'cdn.jsdelivr.net' in r.url else None)
    p = ctx.new_page()
    p.on('pageerror', lambda err: errors.append(str(err)))
    p.set_default_timeout(10000)
    p.goto(BASE)
    p.wait_for_function("navigator.serviceWorker.controller?.state === 'activated'")
    resp = p.reload()
    assert resp.from_service_worker
    p.locator('.mw-hero-primary-btn').wait_for()
    js = p.locator('script[type=module]').first.get_attribute('src')
    assert js in Path('dist/index.html').read_text(encoding='utf8')
    print(width, js, p.evaluate('navigator.serviceWorker.controller.scriptURL'), 'controlled reload', resp.from_service_worker)
    return p


def check_layout(p):
    p.wait_for_timeout(350)
    assert p.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth')
    assert not p.locator('.mw-toast:visible').count()
    for sel in ['.mw-flow-step:first-child', '.mw-candidate-repick-btn']:
        target = p.locator(sel)
        if not target.count():
            continue
        assert target.evaluate("""el => {
            const a = el.getBoundingClientRect()
            return [...document.querySelectorAll('.mw-chooser-inline-error')].every(error => {
                const b = error.getBoundingClientRect()
                return Math.min(a.bottom,b.bottom)<=Math.max(a.top,b.top)
                    || Math.min(a.right,b.right)<=Math.max(a.left,b.left)
            })
        }""")


def mobile(browser, w, h):
    p = start(browser, w, h)
    for switch in (False, True):
        for bad_image in (False, True):
            p.locator('.mw-candidate-repick-btn' if switch else '.mw-hero-primary-btn').click()
            if bad_image:
                p.locator('.mw-photo-action-btn input').last.set_input_files(
                    dict(name='invalid.jpg', mimeType='image/jpeg', buffer=b'not an image'))
            else:
                p.locator('.mw-search-row input').fill('')
                p.locator('.mw-search-row button').click()
            alert = p.locator('.mw-chooser-inline-error')
            expect(alert).to_contain_text('照片解析失败' if bad_image else '请输入衣服名称')
            check_layout(p)
            p.locator('.mw-switcher-cancel-btn' if switch else '.mw-hero-primary-btn').click()
            expect(alert).to_have_count(0)
            check_layout(p)
        if not switch:
            select_sweater(p)
    print(w, 'empty and bad images, initial + switch, no overlap/overflow')
    p.context.close()


def select_sweater(p):
    p.locator('.mw-hero-primary-btn').click()
    p.locator('.mw-search-row input').fill(SWEATER)
    p.locator('.mw-search-row button').click()
    expect(p.locator('.mw-candidate-name')).to_contain_text(SWEATER)


def onboarding(browser):
    p = start(browser, 1280, 800)
    expect(p.locator('.mw-onboarding-hero .mw-btn-primary:visible')).to_have_count(1)
    expect(p.get_by_text('先用示例看看', exact=True)).to_be_visible()
    assert '我的衣橱 (示例)' in p.locator('body').inner_text() and '(11)' not in p.locator('body').inner_text()
    p.get_by_text('添加我的旧衣', exact=True).click()
    expect(p.locator('.mw-modal form > .mw-form-field')).to_have_count(3)
    expect(p.locator('.mw-modal-details-collapse[open]')).to_have_count(0)
    expect(p.locator('[role=radio]')).to_have_count(6)
    expect(p.locator('.mw-modal button[aria-pressed]')).to_have_count(13)
    p.locator('#mw-garment-name-input').fill(PANTS)
    expect(p.locator('[aria-checked=true][role=radio]')).to_have_text('裤装')
    expect(p.locator('.mw-modal [aria-pressed=true]')).to_have_text('曜石黑')
    assert all(g['name'] not in p.locator('body').inner_text() for g in wardrobe(p))
    p.screenshot(path=OUT / 'audit_quick.png')
    photo = p.locator('.mw-modal-preview-art').screenshot()
    p.locator('.mw-modal input[type=file]').set_input_files(dict(name='input.png', mimeType='image/png', buffer=photo))
    expect(p.locator('.mw-modal img[alt=实拍缩图]')).to_be_visible()
    p.locator('.mw-modal button[aria-label=关闭]').click()
    p.locator('.mw-hero-primary-btn').click()
    p.locator('.mw-photo-action-btn input[capture]').set_input_files(
        dict(name='input.png', mimeType='image/png', buffer=photo))
    expect(p.locator('.mw-modeling-thumb')).to_be_visible()
    p.context.close()
    p = start(browser, 1280, 800)
    select_sweater(p)
    expect(p.locator('.mw-complementary-prompt')).to_contain_text('你平时最常穿哪条裤子或裙子')
    p.get_by_text('输入名称录入', exact=True).click()
    p.locator('#mw-garment-name-input').fill(PANTS)
    p.get_by_text('保存并试搭', exact=True).click()
    stage = p.locator('.mw-stage-worn-pills')
    expect(stage).to_contain_text(PANTS)
    expect(stage).to_contain_text(SWEATER)
    expect(p.locator('.mw-stage-worn-pill')).to_have_count(2)
    expect(p.locator('.mw-stage-fg-svg > g[transform="translate(40, 9)"] > g')).to_have_count(2)
    expect(p.locator('.mw-candidate-name')).to_contain_text(SWEATER)
    verdict = p.locator('.mw-verdict-panel').inner_text()
    assert '1 件个人旧衣' in verdict and not re.search(r'新增\s*0\s*天|建议暂缓', verdict)
    g, = wardrobe(p)
    assert g['name'] == PANTS and g['colorHex'].upper() == '#1B1C20' and g['bottomSubType'] == 'pants'
    print(stage.inner_text(), verdict, g['colorHex'])
    assert '我的衣橱 (1)' in p.locator('body').inner_text()
    p.screenshot(path=OUT / 'audit_pair.png', full_page=True)
    wardrobe(p, True)
    p.reload()
    p.get_by_text('我的衣橱 (1)', exact=True).filter(visible=True).first.click()
    p.locator('[title=编辑衣物]').click()
    p.locator('.mw-modal').get_by_text('酒红', exact=True).click()
    p.locator('.mw-modal button[type=submit]').click()
    expect(p.locator('.mw-modal')).to_have_count(0)
    edited, = wardrobe(p)
    assert edited['color'] == 'burgundy_red' and edited['priceCny'] == 489
    assert edited['confidence'] == dict(color=1, length=.65, fit=.6, texture=.55, thickness=.5)
    print('edit', edited['priceCny'], edited['confidence'])
    p.context.close()


def report(browser):
    p = start(browser, 1280, 800)
    for route in ['/', '/sw.js', '/registerSW.js']:
        resp = p.request.get(BASE + route)
        assert resp.status == 200 and resp.headers['cache-control'] == 'no-cache, no-store, must-revalidate'
        print(route, resp.status, resp.headers['cache-control'])
    p.get_by_text('技术验证报告', exact=True).click()
    table = p.locator('.mw-plain-eval-table:visible').first
    expect(table).to_contain_text('40.91%')
    expect(table).to_contain_text('57.04%')
    text = p.locator('body').inner_text()
    assert '60.51%' in text and '3,845' in text
    old = p.get_by_text(re.compile('27[.]0%|25[.]5%|28[.]5%|（当前系统）'))
    print('legacy text nodes', old.evaluate_all("""els=>els.map(el=>[
        el.innerText,el.closest('details')?.open,el.getBoundingClientRect().height])"""))
    expect(old.filter(visible=True)).to_have_count(0)
    print(table.inner_text())
    p.screenshot(path=OUT / 'audit_report.png')
    p.context.close()


if __name__ == '__main__':
    errors, cdn = [], []
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        print(b.version)
        report(b)
        onboarding(b)
        mobile(b, 360, 800)
        mobile(b, 390, 844)
        b.close()
    print('page errors, jsdelivr', errors, cdn)
    assert not errors and not cdn
