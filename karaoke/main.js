{
  const params = new URLSearchParams(location.search);
  const code = (params.get("r") || "").toUpperCase();
  if (/^[A-Z]{5}$/.test(code)) startPhone(code);
  else {
    $("home").hidden = false;
    // A tap is needed before browsers allow sound, so the party always starts with a button.
    try { if (sessionStorage.ptmTv) $("startTv").textContent = "Pick up where we left off"; } catch {}
    $("startTv").onclick = startTv;
    $("codeForm").onsubmit = e => {
      e.preventDefault(); const c = $("codeIn").value.trim().toUpperCase();
      if (/^[A-Z]{5}$/.test(c)) { params.set("r", c); location.search = params; } else $("codeIn").focus();
    };
  }
}
