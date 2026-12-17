(() => {
  "use strict";
  const sectionId = "rdt-home-popular-routes";
  const routes = [
    { title: "Gudiyatham to Chennai", href: "/gudiyatham-to-chennai-taxi", text: "One-way taxi service from Gudiyatham to Chennai." },
    { title: "Neyveli to Chennai", href: "/neyveli-to-chennai-taxi", text: "Book a comfortable drop taxi from Neyveli to Chennai." },
    { title: "Panruti to Chennai", href: "/panruti-to-chennai-taxi", text: "Travel from Panruti to Chennai with one-way fare options." }
  ];
  function mount() {
    const app = document.querySelector("app-root");
    const footer = app && app.querySelector("app-footer");
    if (!app || !footer || document.getElementById(sectionId)) return;
    const section = document.createElement("section");
    section.id = sectionId;
    section.setAttribute("aria-labelledby", "rdt-home-popular-routes-title");
    section.innerHTML = `
      <style>
        #${sectionId}{padding:56px 0;background:#f7f9fc}
        #${sectionId} .rdt-pr-wrap{width:min(1140px,calc(100% - 32px));margin:auto}
        #${sectionId} .rdt-pr-kicker{color:#e87522;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;margin:0 0 8px}
        #${sectionId} h2{font-size:clamp(24px,3vw,34px);line-height:1.2;font-weight:800;color:#182433;margin:0 0 10px}
        #${sectionId} .rdt-pr-intro{color:#5d6876;max-width:720px;margin:0 0 24px}
        #${sectionId} .rdt-pr-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
        #${sectionId} .rdt-pr-card{background:#fff;border:1px solid #e7ebf0;border-radius:14px;padding:22px;box-shadow:0 5px 18px rgba(20,35,55,.05)}
        #${sectionId} .rdt-pr-card h3{font-size:19px;font-weight:750;margin:0 0 8px;color:#1d2a39}
        #${sectionId} .rdt-pr-card p{color:#647181;margin:0 0 16px;line-height:1.55}
        #${sectionId} .rdt-pr-card a{display:inline-block;color:#d96517;font-weight:700;text-decoration:none}
        #${sectionId} .rdt-pr-card a:hover{text-decoration:underline}
        #${sectionId} .rdt-pr-all{display:inline-block;margin-top:22px;padding:11px 18px;border-radius:8px;background:#e87522;color:#fff;font-weight:700;text-decoration:none}
        @media(max-width:767px){#${sectionId}{padding:40px 0}#${sectionId} .rdt-pr-grid{grid-template-columns:1fr;gap:12px}#${sectionId} .rdt-pr-card{padding:18px}}
      </style>
      <div class="rdt-pr-wrap">
        <p class="rdt-pr-kicker">Explore routes</p>
        <h2 id="rdt-home-popular-routes-title">Popular One-Way Taxi Routes</h2>
        <p class="rdt-pr-intro">Explore popular routes to Chennai and find a convenient one-way drop taxi with Rainbows Drop Taxi.</p>
        <div class="rdt-pr-grid">
          ${routes.map(route => `<article class="rdt-pr-card"><h3>${route.title}</h3><p>${route.text}</p><a href="${route.href}">View route details →</a></article>`).join("")}
        </div>
        <a class="rdt-pr-all" href="/popular-routes-tamil-nadu">View all popular routes</a>
      </div>`;
    footer.parentNode.insertBefore(section, footer);
  }
  function start() {
    mount();
    const app = document.querySelector("app-root");
    if (!app || window.__rdtPopularRoutesObserver) return;
    const observer = new MutationObserver(() => mount());
    observer.observe(app, { childList: true, subtree: true });
    window.__rdtPopularRoutesObserver = observer;
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
  let attempts = 0;
  const retry = () => { if (document.getElementById(sectionId) || attempts++ > 40) return; start(); setTimeout(retry, 250); };
  retry();
})();