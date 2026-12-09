// 메인 페이지 탭(전체·설산·종주·오르GO 함양·영남알프스) 안에 들어갔을 때: 위쪽 탭·머리말을 숨기고,
// 링크는 메인 화면 전체로 열고(_top), 내용 높이를 메인에 알려 칸 높이를 맞춰요. 따로 열면 아무것도 안 해요.
(() => {
  if (window.top === window.self) return;
  const de = document.documentElement; de.classList.add("inframe");
  // 칸 안에서 따로 스크롤되지 않게: 휠·손가락 스크롤이 바로 메인 페이지로 넘어가도록
  const st = document.createElement("style"); st.textContent = "html.inframe,html.inframe body{overflow:hidden!important;overscroll-behavior:none}"; document.head.appendChild(st);
  const base = document.createElement("base"); base.target = "_top"; document.head.appendChild(base);
  let last = 0;
  const post = () => { const b = document.body; if (!b) return;
    const h = Math.ceil(b.getBoundingClientRect().height + parseFloat(getComputedStyle(b).marginTop || 0) + parseFloat(getComputedStyle(b).marginBottom || 0)) + 4;
    if (Math.abs(h - last) > 2) { last = h; parent.postMessage({ hikesFrameH: h, path: location.pathname }, location.origin); } };
  addEventListener("DOMContentLoaded", () => { post(); new ResizeObserver(post).observe(document.body); });
  addEventListener("load", post);
})();
