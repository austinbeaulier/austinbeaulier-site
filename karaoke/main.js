{
  const params = new URLSearchParams(location.search);
  const code = (params.get("r") || "").toUpperCase();
  if (/^[A-Z]{5}$/.test(code)) startPhone(code);
  else {
    $("home").hidden = false;
    // A tap is needed before browsers allow sound, so the party always starts with a button.
    const old = savedParty();
    if (old) { $("startTv").textContent = `Carry on with party ${old.code}`; $("startNew").hidden = false; }
    $("startTv").onclick = () => startTv();
    $("startNew").onclick = () => startTv(true);
    $("codeForm").onsubmit = e => {
      e.preventDefault(); const c = $("codeIn").value.trim().toUpperCase();
      if (/^[A-Z]{5}$/.test(c)) { params.set("r", c); location.search = params; } else $("codeIn").focus();
    };
  }
}
