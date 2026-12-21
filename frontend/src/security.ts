import {api} from './data'

export interface Session {
  username: string
  role: 'admin' | 'analyst' | 'reviewer'
  demo: boolean
  mfa: boolean
  localDemoLogin?: boolean
}
export interface Proposal {
  id: string
  rule_id: string
  proposed_by: string
  status: string
  weight: number
  enabled: boolean
  base_version: number
}

export function canDecide(session: Session, proposal: Proposal) {
  return proposal.status === 'PENDING' && session.username !== proposal.proposed_by &&
    (session.role === 'admin' || session.role === 'reviewer')
}

export function confirmIdentity(session: Session, title: string, detail: string) {
  return new Promise<boolean>(resolve => {
    const dialog = document.createElement('dialog')
    dialog.className = 'sensitive-dialog'
    dialog.setAttribute('aria-labelledby', 'sensitive-title')
    dialog.innerHTML = '<form><h2 id="sensitive-title"></h2><p></p><label>Password<input name="password" type="password" autocomplete="current-password" required></label><label>Authenticator code (if enabled)<input name="otp" autocomplete="one-time-code" maxlength="6"></label><p role="alert"></p><div class="actions"><button type="button">Cancel</button><button type="submit" class="primary">Confirm</button></div></form>'
    dialog.querySelector('h2')!.textContent = title
    dialog.querySelector('p')!.textContent = detail
    if (session.localDemoLogin && session.username === 'admin') {
      dialog.querySelectorAll('label')[1].firstChild!.textContent = 'Local demo code (admin)'
      dialog.querySelector<HTMLInputElement>('[name=otp]')!.required = true
    }
    const submit = dialog.querySelector<HTMLButtonElement>('[type=submit]')!
    dialog.querySelector('button')!.onclick = () => dialog.close()
    dialog.onclose = () => {dialog.remove(); resolve(dialog.returnValue === 'verified')}
    const form = dialog.querySelector('form')!
    form.onsubmit = async event => {
      event.preventDefault()
      if (submit.disabled) return
      submit.disabled = true
      try {
        await api('reauth', {username: session.username, ...Object.fromEntries(new FormData(form))})
        if (dialog.open) dialog.close('verified')
      } catch (error) {
        dialog.querySelector('[role=alert]')!.textContent = (error as Error).message
        submit.disabled = false
      }
    }
    document.body.append(dialog)
    dialog.showModal()
  })
}
