// 상세·기록 페이지 사진 갤러리 (메인 날짜 카드 갤러리와 같은 모양·동작)
//  사진·경로 캡처를 누르면 화면 가득 크게(자르지 않은 전체). 위에 '지금 / 전체' 번호, 아래에 사진 설명
//  넘기기: ‹ › 버튼 · ← → 키 · 좌우로 밀기 · 마우스 휠 — 지금 사진이 살짝 밀리며 사라지고 다음 사진이 반대쪽에서 들어옴
//  닫기: ✕ · 바깥 누르기 · Esc
(() => {
  const imgs = [...document.querySelectorAll("main figure img, .gallery figure img")].filter((g, k, a) => !g.closest("a") && a.indexOf(g) === k);
  if (!imgs.length) return;
  const css = document.createElement("style");
  css.textContent = `main figure img,.gallery figure img{cursor:zoom-in}
    #lbx{position:fixed;inset:0;z-index:100;background:rgba(10,14,12,.92);display:flex;align-items:center;justify-content:center;flex-direction:column}
    #lbx[hidden]{display:none}
    #lbx img{max-width:94vw;max-height:calc(100vh - 160px);object-fit:contain;border-radius:6px;touch-action:pinch-zoom}
    #lbx p{color:#ddd;font-size:14px;margin:10px 16px 0;text-align:center;min-height:1.2em}
    #lbx button{position:absolute;background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:50%;width:44px;height:44px;font-size:24px;cursor:pointer}
    #lbx .x{top:14px;right:14px;font-size:20px} #lbx .p{left:10px;top:50%;transform:translateY(-50%)} #lbx .n{right:10px;top:50%;transform:translateY(-50%)}
    #lbx .c{position:absolute;top:22px;left:50%;transform:translateX(-50%);color:#fff;font-size:15px;font-weight:600;letter-spacing:.5px;background:rgba(255,255,255,.14);border-radius:999px;padding:4px 14px;pointer-events:none}
    #lbx .c small{font-weight:400;color:#cfd6d2;font-size:13px}
    #lbx.one .p,#lbx.one .n,#lbx.one .c{display:none}`;
  document.head.appendChild(css);
  const lb = document.createElement("div"); lb.id = "lbx"; lb.hidden = true;
  lb.innerHTML = '<span class="c"></span><button class="x" aria-label="닫기">✕</button><button class="p" aria-label="이전 사진">‹</button><img alt=""><button class="n" aria-label="다음 사진">›</button><p></p>';
  document.body.appendChild(lb);
  lb.classList.toggle("one", imgs.length < 2);
  const im = lb.querySelector("img"), cap = lb.querySelector("p"), cnt = lb.querySelector(".c");
  // 위키미디어 썸네일이면 원본 파일로
  const srcOf = g => { const u = g.currentSrc || g.src, m = u.match(/^(.*\/commons)\/thumb(\/[^/]+\/[^/]+\/[^/]+)\/[^/]+$/); return m ? m[1] + m[2] : u; };
  const capOf = g => { const f = g.closest("figure"); return (f && f.querySelector("figcaption") || {}).textContent || g.alt || ""; };
  const pre = k => { const x = new Image(); x.src = srcOf(imgs[(k + imgs.length) % imgs.length]); return x; };
  let i = 0, seq = 0;
  const label = () => { cnt.innerHTML = `${i + 1} <small>/ ${imgs.length}</small>`; cap.textContent = capOf(imgs[i]); im.alt = imgs[i].alt; };
  const go = d => { i = (i + d + imgs.length) % imgs.length; const my = ++seq, nx = pre(i); label();
    if (!im.animate) { im.src = nx.src; return; }
    const out = im.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateX(${-d * 48}px)` }], { duration: 150, easing: "ease-in", fill: "forwards" });
    Promise.all([out.finished.catch(() => {}), (nx.decode ? nx.decode() : Promise.resolve()).catch(() => {})]).then(() => {
      if (my !== seq) return; im.src = nx.src; out.cancel();
      im.animate([{ opacity: 0, transform: `translateX(${d * 48}px)` }, { opacity: 1, transform: "none" }], { duration: 240, easing: "cubic-bezier(.22,.61,.36,1)" });
      pre(i + 1); pre(i - 1); }); };
  const open = k => { i = k; ++seq; im.src = srcOf(imgs[i]); label(); lb.hidden = false; document.body.style.overflow = "hidden";
    if (imgs.length > 1) { pre(i + 1); pre(i - 1); } };
  const close = () => { lb.hidden = true; document.body.style.overflow = ""; };
  imgs.forEach((g, k) => g.addEventListener("click", e => { e.preventDefault(); open(k); }));
  lb.addEventListener("click", e => {
    if (e.target.closest(".p")) go(-1); else if (e.target.closest(".n")) go(1);
    else if (e.target === im && imgs.length > 1) go(1); else close(); });
  addEventListener("keydown", e => { if (lb.hidden) return; if (e.key === "Escape") close(); if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); });
  // 휠: 아래·오른쪽 = 다음, 위·왼쪽 = 이전 (한 번 굴림에 한 장)
  let wT = 0; lb.addEventListener("wheel", e => { e.preventDefault(); if (imgs.length < 2 || Date.now() - wT < 420) return;
    const v = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX; if (Math.abs(v) < 4) return; wT = Date.now(); go(v > 0 ? 1 : -1); }, { passive: false });
  let sx = null;
  lb.addEventListener("touchstart", e => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  lb.addEventListener("touchend", e => { if (sx == null) return; const d = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(d) > 40 && imgs.length > 1) { e.preventDefault(); go(d < 0 ? 1 : -1); } });
})();
