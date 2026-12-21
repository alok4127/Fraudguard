async function showLocalSignIn() {
  const response = await fetch('/api/ready', {cache: 'no-store'});
  if (!response.ok) return;
  const status = await response.json();
  if (!status.demo || !status.localDemoLogin) return;
  function update() {
    for (const field of document.querySelectorAll('input[name="otp"]:not([data-demo])')) {
      field.dataset.demo = 'true';
      field.inputMode = 'text';
      const label = field.closest('label');
      if (label && label.firstChild?.nodeType === Node.TEXT_NODE) {
        label.firstChild.textContent = 'Authenticator code';
      }
      const hint = document.createElement('small');
      hint.textContent = 'Local demo only. For administrator access, enter admin in all three fields.';
      (label || field).after(hint);
    }
  }
  update();
  new MutationObserver(update).observe(document.body, {childList: true, subtree: true});
}
showLocalSignIn().catch(() => {});
