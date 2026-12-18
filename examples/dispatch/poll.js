const main = document.querySelector("main");
const live = document.querySelector("#live");
let previous;
async function poll() {
  try {
    const res = await fetch("/board"+location.search, {signal:AbortSignal.timeout(6000)});
    if (!res.ok) throw Error("Unavailable");
    const data = await res.text();
    if (previous !== data) {
      const opened = [...main.querySelectorAll("details[open]")].map(e=>e.id);
      main.innerHTML = data;
      for (const id of opened) document.getElementById(id)?.setAttribute("open","");
      previous=data;
    }
    live.textContent = "● Live " + new Date().toLocaleTimeString("en-GB");
  } catch {
    live.textContent = "Offline · stale data";
  } finally {
    setTimeout(poll, document.hidden ? 15000 : 3000);
  }
}
poll();
