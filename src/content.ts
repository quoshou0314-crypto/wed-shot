// Wed Shot 內容腳本:只在被工具頁內嵌的「第一層」框架中作用
// (工具頁透過 chrome.tabs.sendMessage 對它下指令;收到 hello 前完全靜默)
(() => {
  const isFirstLevelFrame =
    window !== window.top && window.parent === window.top;
  if (!isFirstLevelFrame) return;

  let active = false;
  let hiddenEls: { el: HTMLElement; vis: string }[] = [];

  // ---- 擷取信標:讓工具頁「量」到這個框架的畫面已經以 100% 合成 ----
  // 工具頁把畫面切到 100% 後,這個跨程序框架要自己重新點陣化、送出新畫面,
  // 時間長短看網頁有多忙,工具頁無從得知(等影格、等毫秒都是猜)。
  // 改成在畫面裡放一小塊 1px 黑白圖樣:工具頁只截這一小塊,讀到「純黑純白、
  // 圖樣正確」= 這個框架的 100% 畫面(連同同一次寫入的浮動元件隱藏)已經上螢幕;
  // 還是舊的縮放畫面時,1px 細線會被重新取樣成灰階,讀不到。
  // 圖樣(CSS px,外圍 2px 白邊):上半 3 條 1px 黑直線、下半 1 條 3px 黑塊
  //   → 逐列的色段數 = 7 / 3,頁面內容幾乎不可能剛好長這樣(用來確認信標已移除)
  const BEACON_W = 10;
  const BEACON_H = 8;
  let beaconEl: HTMLElement | null = null;

  function removeBeacon(): void {
    beaconEl?.remove();
    beaconEl = null;
  }

  /** 把信標放在 (bx, by) 的左上方(右下角貼齊該點),回傳實際位置 */
  function placeBeacon(
    bx: number,
    by: number,
  ): { x: number; y: number } | null {
    removeBeacon();
    const de = document.documentElement;
    if (!de) return null;
    const fit = (v: number, max: number): number =>
      Math.min(Math.max(Math.floor(v), 0), Math.max(max, 0));
    const x = fit(bx - BEACON_W, de.clientWidth - BEACON_W);
    const y = fit(by - BEACON_H, de.clientHeight - BEACON_H);
    const box = (
      tag: string,
      css: Record<string, string>,
    ): HTMLElement => {
      const el = document.createElement(tag);
      // 行內 !important:蓋過網頁任何樣式(含 * { … !important })
      el.style.setProperty('all', 'initial', 'important');
      for (const [k, v] of Object.entries(css)) {
        el.style.setProperty(k, v, 'important');
      }
      return el;
    };
    const root = box('wedshot-beacon', {
      display: 'block',
      position: 'fixed',
      left: `${x}px`,
      top: `${y}px`,
      width: `${BEACON_W}px`,
      height: `${BEACON_H}px`,
      overflow: 'hidden',
      background: '#fff',
      'z-index': '2147483647',
      'pointer-events': 'none',
    });
    const bar = (l: number, t: number, w: number, h: number): void => {
      root.appendChild(
        box('wedshot-bar', {
          display: 'block',
          position: 'absolute',
          left: `${l}px`,
          top: `${t}px`,
          width: `${w}px`,
          height: `${h}px`,
          background: '#000',
        }),
      );
    };
    bar(2, 2, 1, 2);
    bar(4, 2, 1, 2);
    bar(6, 2, 1, 2);
    bar(2, 4, 3, 2);
    de.appendChild(root);
    try {
      // 進 top layer:蓋過網頁的 modal <dialog> / popover(它們在 z-index 之上)
      root.setAttribute('popover', 'manual');
      root.showPopover();
    } catch {
      /* 不支援 popover 時維持 z-index 最上層 */
    }
    beaconEl = root;
    return { x, y };
  }

  function docSize(): { docW: number; docH: number } {
    const de = document.documentElement;
    const body = document.body;
    return {
      docW: Math.max(de?.scrollWidth ?? 0, body?.scrollWidth ?? 0),
      docH: Math.max(de?.scrollHeight ?? 0, body?.scrollHeight ?? 0),
    };
  }

  /** 頁面捲軸在版面內佔掉的寬 / 高(覆蓋式捲軸為 0) */
  function scrollbarSize(): { sbW: number; sbH: number } {
    const de = document.documentElement;
    const fit = (v: number): number =>
      Number.isFinite(v) ? Math.min(Math.max(Math.round(v), 0), 40) : 0;
    return {
      sbW: fit(window.innerWidth - (de?.clientWidth ?? window.innerWidth)),
      sbH: fit(window.innerHeight - (de?.clientHeight ?? window.innerHeight)),
    };
  }

  function snapshot() {
    return {
      type: 'wedshot:scrollpos',
      x: window.scrollX,
      y: window.scrollY,
      href: location.href,
      ...docSize(),
      ...scrollbarSize(),
    };
  }

  function post(msg: object): void {
    if (!active) return;
    try {
      void chrome.runtime.sendMessage(msg).catch(() => {
        /* 工具頁不在時忽略 */
      });
    } catch {
      /* 擴充功能重載後的孤兒腳本 */
    }
  }

  function report(): void {
    post(snapshot());
  }

  let raf = 0;
  window.addEventListener(
    'scroll',
    () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        report();
      });
    },
    { passive: true },
  );

  // 捲軸出現/消失(內容載入後才變長等)時回報,工具頁據此加寬畫面,內容區維持輸入尺寸
  let lastSb = '';
  function watchScrollbar(): void {
    const de = document.documentElement;
    if (!de) return;
    new ResizeObserver(() => {
      const { sbW, sbH } = scrollbarSize();
      const key = `${sbW},${sbH}`;
      if (key === lastSb) return;
      lastSb = key;
      report();
    }).observe(de);
  }
  if (document.documentElement) watchScrollbar();
  else document.addEventListener('DOMContentLoaded', watchScrollbar, { once: true });

  // ---- 直接開圖片網址:白底、寬度 fit、置中 ----
  // Chrome 在 iframe 裡不會 shrink-to-fit(那是頂層分頁才有的行為):
  // 圖比畫面寬就直接被截斷 + 長出捲軸,得手動把「尺寸」調成原圖寬度才拍得到滿版。
  // 覆寫成:畫面寬 < 圖片寬 → 縮到剛好滿寬;畫面寬 > 圖片寬 → 原尺寸置中(不放大)。
  //
  // 時機要快:等 hello 才套會晚到 iframe 的 load 之後(大圖=整張下載完),
  // 畫面會先閃一次原尺寸。改成 document_start 就地判斷 —— 樣式先進場,
  // <img> 之後才被解析出來也照樣套得到,零重排閃動。
  function styleImageDocument(): void {
    const ct = document.contentType || '';
    if (!/^image\//i.test(ct) || /svg/i.test(ct)) return; // SVG 文件沒有 <img>
    if (document.getElementById('__wedshot-imgdoc')) return;
    const root = document.head ?? document.documentElement;
    if (!root) return;
    const st = document.createElement('style');
    st.id = '__wedshot-imgdoc';
    st.textContent = [
      'html, body { background: #fff !important; margin: 0 !important; }',
      // safe center:圖比畫面高時,一般的 center 會把溢出的部分推到捲不到的上方
      'body { min-height: 100vh; display: flex;',
      '       align-items: safe center; justify-content: safe center; }',
      // !important 蓋掉檢視頁寫在 img 內嵌樣式上的縮放(含點擊放大);
      // margin 歸零,置中一律交給 safe center(auto margin 沒有 safe 行為)
      'body > img { display: block !important; margin: 0 !important;',
      '             max-width: 100% !important; width: auto !important;',
      '             height: auto !important; cursor: default !important; }',
    ].join('\n');
    root.appendChild(st);
  }

  /** 是否被本擴充的工具頁內嵌 —— ancestorOrigins 是同步的,不必等 hello */
  function embeddedByPanel(): boolean {
    try {
      const origins = location.ancestorOrigins;
      if (!origins || origins.length === 0) return false;
      return origins[0] === chrome.runtime.getURL('').replace(/\/$/, '');
    } catch {
      return false; // 取不到就退回:等 hello 再套
    }
  }

  if (embeddedByPanel()) styleImageDocument();

  // ---- 按住 Ctrl:游標改為十字(表示可框選) ----
  const crossStyle = document.createElement('style');
  crossStyle.textContent =
    '.__wedshot-cross, .__wedshot-cross * { cursor: crosshair !important; }';

  function setCross(on: boolean): void {
    const root = document.documentElement;
    if (on) {
      if (!crossStyle.isConnected) {
        (document.head ?? root).appendChild(crossStyle);
      }
      root.classList.add('__wedshot-cross');
    } else {
      root.classList.remove('__wedshot-cross');
    }
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (active && e.key === 'Control') setCross(true);
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (e.key === 'Control') setCross(false);
    },
    true,
  );
  window.addEventListener('blur', () => setCross(false));

  // ---- Ctrl+拖曳框選:攔截並把座標轉發給工具頁 ----
  let fwdDragging = false;
  // 工具頁那邊正在框選(灰色區起手):框選期間網頁不可捲動
  let scrollLocked = false;

  window.addEventListener(
    'mousedown',
    (e) => {
      if (!active || !e.ctrlKey || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      fwdDragging = true;
      post({
        type: 'wedshot:dragstart',
        x: e.clientX,
        y: e.clientY,
        shift: e.shiftKey,
      });
    },
    true,
  );

  window.addEventListener(
    'mousemove',
    (e) => {
      if (!fwdDragging) return;
      e.preventDefault();
      e.stopPropagation();
      post({
        type: 'wedshot:dragmove',
        x: e.clientX,
        y: e.clientY,
        shift: e.shiftKey,
      });
    },
    true,
  );

  window.addEventListener(
    'mouseup',
    (e) => {
      if (!fwdDragging) return;
      fwdDragging = false;
      e.preventDefault();
      e.stopPropagation();
      post({
        type: 'wedshot:dragend',
        x: e.clientX,
        y: e.clientY,
        shift: e.shiftKey,
      });
    },
    true,
  );

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && fwdDragging) {
        fwdDragging = false;
        post({ type: 'wedshot:dragcancel' });
      }
    },
    true,
  );

  // Ctrl+滾輪 → 工具頁縮放(並阻止瀏覽器縮放整個分頁);
  // 框選中的一般滾輪 → 擋掉,網頁不捲動(框選是版面座標,捲了會對不上內容)
  window.addEventListener(
    'wheel',
    (e) => {
      if (!active) return;
      if (e.ctrlKey) {
        e.preventDefault();
        post({ type: 'wedshot:zoomstep', dir: e.deltaY < 0 ? 1 : -1 });
      } else if (fwdDragging || scrollLocked) {
        e.preventDefault();
      }
    },
    { passive: false, capture: true },
  );

  chrome.runtime.onMessage.addListener(
    (
      msg: {
        type?: string;
        dx?: number;
        dy?: number;
        x?: number;
        y?: number;
        bx?: number;
        by?: number;
        on?: boolean;
      },
      _sender,
      sendResponse,
    ) => {
      if (msg?.type === 'wedshot:scrolllock') {
        scrollLocked = !!msg.on;
        sendResponse({ ok: true });
      } else if (msg?.type === 'wedshot:cross') {
        // 焦點在工具頁時,由面板代為通知 Ctrl 按下/放開
        setCross(!!msg.on);
        sendResponse({ ok: true });
      } else if (msg?.type === 'wedshot:hello') {
        active = true;
        styleImageDocument(); // 備援:ancestorOrigins 取不到時才輪到這裡
        report();
        sendResponse(snapshot());
      } else if (msg?.type === 'wedshot:scroll') {
        window.scrollBy(msg.dx ?? 0, msg.dy ?? 0);
        report();
        sendResponse(snapshot());
      } else if (msg?.type === 'wedshot:scrollto') {
        window.scrollTo(msg.x ?? 0, msg.y ?? 0);
        report();
        sendResponse(snapshot());
      } else if (msg?.type === 'wedshot:hidefixed') {
        // 擷取時隱藏浮動元件:fixed 一律隱藏;sticky 在頁面已捲動時隱藏。
        // 單趟 TreeWalker 只讀不寫、最後才一次寫:讀寫交錯會讓每次 getComputedStyle
        // 都重算整棵樣式樹(實測 ASUS 產品頁 0.3–1.3 秒 → 0.05–0.2 秒);
        // display:none 子樹整棵跳過(裡面的 fixed 本來就看不到)、SVG 內部元素跳過
        hiddenEls = [];
        const scrolled = window.scrollY > 0 || window.scrollX > 0;
        const found: HTMLElement[] = [];
        if (document.body) {
          const walker = document.createTreeWalker(
            document.body,
            NodeFilter.SHOW_ELEMENT,
            {
              acceptNode(n) {
                const el = n as Element;
                if (el instanceof SVGElement && el.ownerSVGElement) {
                  return NodeFilter.FILTER_REJECT;
                }
                const cs = getComputedStyle(el);
                if (cs.display === 'none') return NodeFilter.FILTER_REJECT;
                const pos = cs.position;
                if (
                  (pos === 'fixed' || (pos === 'sticky' && scrolled)) &&
                  cs.visibility !== 'hidden'
                ) {
                  return NodeFilter.FILTER_ACCEPT;
                }
                return NodeFilter.FILTER_SKIP;
              },
            },
          );
          let n: Node | null;
          while ((n = walker.nextNode())) found.push(n as HTMLElement);
        }
        for (const el of found) {
          hiddenEls.push({ el, vis: el.style.visibility });
          el.style.visibility = 'hidden';
        }
        // 信標與隱藏在同一次寫入 → 同一個影格上螢幕:工具頁讀到信標,
        // 就代表隱藏後的畫面也已合成。不等影格、不等毫秒,寫完立刻回覆。
        // 一併回報最新捲軸尺寸:擷取範圍要排除捲軸那一條
        const beacon =
          typeof msg.bx === 'number' && typeof msg.by === 'number'
            ? placeBeacon(msg.bx, msg.by)
            : null;
        sendResponse({
          ok: true,
          hidden: hiddenEls.length,
          beacon,
          ...scrollbarSize(),
        });
      } else if (msg?.type === 'wedshot:beaconoff') {
        removeBeacon();
        sendResponse({ ok: true });
      } else if (msg?.type === 'wedshot:showfixed') {
        removeBeacon();
        for (const h of hiddenEls) h.el.style.visibility = h.vis;
        hiddenEls = [];
        sendResponse({ ok: true });
      } else if (msg?.type === 'wedshot:info') {
        sendResponse(snapshot());
      }
      return false;
    },
  );
})();
