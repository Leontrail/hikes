// 사진·경로 캡처를 누르면 화면 가득 크게(자르지 않은 전체) — 좌우로 넘기기, ✕·바깥·Esc 로 닫기
(() => {
  const imgs = [...document.querySelectorAll("main figure img")].filter(g => !g.closest("a"));
  if (!imgs.length) return;
  const css = document.createElement("style");
  css.textContent = `main figure img{cursor:zoom-in}
    #lbx{position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.92);display:flex;align-items:center;justify-content:center;flex-direction:column}
    #lbx[hidden]{display:none}
    #lbx img{max-width:100vw;max-height:calc(100vh - 60px);object-fit:contain;background:#fff1;touch-action:pinch-zoom}
    #lbx p{color:#ddd;font-size:14px;margin:8px 12px 0;text-align:center}
    #lbx button{position:absolute;background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:50%;width:44px;height:44px;font-size:24px;cursor:pointer}
    #lbx .x{top:12px;right:12px;font-size:20px} #lbx .p{left:10px;top:50%} #lbx .n{right:10px;top:50%}`;
  document.head.appendChild(css);
  const lb = document.createElement("div"); lb.id = "lbx"; lb.hidden = true;
  lb.innerHTML = '<button class="x" aria-label="닫기">✕</button><button class="p" aria-label="이전">‹</button><img alt=""><button class="n" aria-label="다음">›</button><p></p>';
  document.body.appendChild(lb);
  const im = lb.querySelector("img"), cap = lb.querySelector("p"); let i = 0;
  const show = k => { i = (k + imgs.length) % imgs.length; const g = imgs[i], f = g.closest("figure");
    const u = g.currentSrc || g.src, m = u.match(/^(.*\/commons)\/thumb(\/[^/]+\/[^/]+\/[^/]+)\/[^/]+$/);
    im.src = m ? m[1] + m[2] : u;   // 위키미디어 썸네일이면 원본 파일로
    im.alt = g.alt; cap.textContent = (f && f.querySelector("figcaption") || {}).textContent || g.alt || ""; };
  const open = k => { show(k); lb.hidden = false; document.body.style.overflow = "hidden"; };
  const close = () => { lb.hidden = true; document.body.style.overflow = ""; };
  imgs.forEach((g, k) => g.addEventListener("click", e => { e.preventDefault(); open(k); }));
  lb.querySelector(".x").onclick = close;
  lb.querySelector(".p").onclick = e => { e.stopPropagation(); show(i - 1); };
  lb.querySelector(".n").onclick = e => { e.stopPropagation(); show(i + 1); };
  lb.addEventListener("click", e => { if (e.target === lb) close(); });
  addEventListener("keydown", e => { if (lb.hidden) return; if (e.key === "Escape") close(); if (e.key === "ArrowLeft") show(i - 1); if (e.key === "ArrowRight") show(i + 1); });
  let sx = null;
  im.addEventListener("touchstart", e => { sx = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  im.addEventListener("touchend", e => { if (sx == null) return; const d = e.changedTouches[0].clientX - sx; sx = null; if (Math.abs(d) > 50) show(i + (d < 0 ? 1 : -1)); }, { passive: true });
  if (imgs.length < 2) lb.querySelectorAll(".p,.n").forEach(b => b.hidden = true);
})();
