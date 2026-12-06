// Keshi Android key maker. Runs in the browser, offline: the key and its password never leave this computer.
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const toBytes = (bin) => Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const toBin = (bytes) => { let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return s; };
  const say = (t, cls) => { const p = $("status"); p.textContent = t; p.className = cls || ""; };

  $("suggest").addEventListener("click", () => {
    const abc = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    const r = crypto.getRandomValues(new Uint32Array(24));
    const pw = [...r].map((x) => abc[x % abc.length]).join("");
    $("pw").value = pw; $("pw2").value = pw; $("pw").type = "text"; $("pw2").type = "text";
    say("Save this password in your password manager now, before creating the key.", "warn");
  });

  $("make").addEventListener("click", async () => {
    const pw = $("pw").value, pw2 = $("pw2").value;
    if (pw.length < 16) return say("The password needs at least 16 characters.", "bad");
    if (pw !== pw2) return say("The two passwords are not the same.", "bad");
    if (!$("saved").checked) return say("Tick the box once the password is saved in your password manager.", "bad");
    $("make").disabled = true;
    say("Creating the key… this takes a few seconds.");
    await new Promise((r) => setTimeout(r, 50));
    try {
      const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 4096, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
      const pkcs8 = await crypto.subtle.exportKey("pkcs8", pair.privateKey);
      const priv = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(toBin(pkcs8)));
      const cert = forge.pki.createCertificate();
      cert.publicKey = forge.pki.setRsaPublicKey(priv.n, priv.e);
      const serial = crypto.getRandomValues(new Uint8Array(16));
      serial[0] &= 0x7f; serial[0] |= 0x10;
      cert.serialNumber = hex(serial);
      const now = new Date();
      cert.validity.notBefore = new Date(now.getTime() - 86400000);
      cert.validity.notAfter = new Date(now.getTime());
      cert.validity.notAfter.setFullYear(now.getFullYear() + 30);
      const name = [{ name: "commonName", value: "Keshi Wallet" }, { name: "organizationName", value: "Keshi Wallet" }];
      cert.setSubject(name);
      cert.setIssuer(name);
      cert.sign(priv, forge.md.sha256.create());
      const p12der = forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(priv, [cert], pw, { algorithm: "aes256", prfAlgorithm: "sha256", saltSize: 16, friendlyName: "keshi", generateLocalKeyId: true, count: 200000 })).getBytes();

      // Check before handing it over: the file opens with this password, and holds this key and this certificate.
      const back = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(p12der), pw);
      const k = back.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag][0].key;
      const c = back.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag][0].cert;
      if (!k || !c || k.n.compareTo(priv.n) !== 0 || c.publicKey.n.compareTo(priv.n) !== 0) throw new Error("the file did not open back as it should");

      const certDer = toBytes(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes());
      const fp = hex(await crypto.subtle.digest("SHA-256", certDer));
      const blob = new Blob([toBytes(p12der)], { type: "application/x-pkcs12" });
      const a = $("download");
      a.href = URL.createObjectURL(blob);
      a.download = "keshi-android-signing.p12";
      $("fp").textContent = fp;
      $("b64").value = btoa(p12der);
      $("pw").value = ""; $("pw2").value = "";
      $("done").hidden = false;
      $("form").hidden = true;
      say("Key created. Nothing was sent anywhere.", "good");
      a.click();
    } catch (e) {
      $("make").disabled = false;
      say("Could not create the key: " + (e && e.message ? e.message : e), "bad");
    }
  });

  for (const b of document.querySelectorAll("[data-copy]")) {
    b.addEventListener("click", async () => {
      const el = $(b.getAttribute("data-copy"));
      try { await navigator.clipboard.writeText(el.value ?? el.textContent); b.textContent = "Copied"; }
      catch { el.select?.(); b.textContent = "Select and copy"; }
    });
  }
})();
