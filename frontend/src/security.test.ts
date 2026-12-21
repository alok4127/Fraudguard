// @vitest-environment jsdom
import {it, expect, vi} from 'vitest'
import {canDecide, type Session, type Proposal} from './security'
import {api} from './data'
const proposal: Proposal = {id:'1',rule_id:'r',enabled:true,weight:45,base_version:1,status:'PENDING',proposed_by:'owner'}
const session: Session = {username:'owner',role:'admin',demo:false,mfa:true}
it('prevents self approval',()=>expect(canDecide(session,proposal)).toBe(false))
it('allows a different admin',()=>expect(canDecide({...session,username:'other'},proposal)).toBe(true))
it('allows an independent reviewer',()=>expect(canDecide({...session,role:'reviewer',username:'r'},proposal)).toBe(true))
it('denies analysts',()=>expect(canDecide({...session,role:'analyst',username:'a'},proposal)).toBe(false))
it('prevents repeat approvals',()=>expect(canDecide({...session,username:'b'},{...proposal,status:'APPROVED'})).toBe(false))
it('preserves the session on failed identity confirmation',async()=>{
  const out=vi.fn()
  window.addEventListener('signed-out',out)
  vi.stubGlobal('fetch',async()=>new Response('{}',{status:401}))
  try {
    await expect(api('reauth',{})).rejects.toThrow()
    expect(out).not.toHaveBeenCalled()
    await expect(api('cases')).rejects.toThrow()
    expect(out).toHaveBeenCalledOnce()
  } finally {vi.unstubAllGlobals();window.removeEventListener('signed-out',out)}
})
it('explains unavailable writes',async()=>{
  vi.stubGlobal('fetch',async()=>new Response('{}',{status:503}))
  try {await expect(api('transactions',{})).rejects.toThrow('Writes unavailable')}
  finally {vi.unstubAllGlobals()}
})
