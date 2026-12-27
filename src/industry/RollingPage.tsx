import {useState} from 'react'
import RollingDesk from '../rolling/RollingDesk'
import '../workbench.css'
import './rollingPage.css'

export default function RollingPage() {
  const [en,setEN]=useState(new URLSearchParams(location.search).get('lang')==='en')
  const pool=new URL('/industry-profit-pool/expectations/rolling',location.origin)
  if (['127.0.0.1','localhost','[::1]'].includes(location.hostname) && location.port==='5176') pool.port='43123'
  if (location.origin==='https://hantrleko.github.io') pool.pathname+='/'
  pool.hash=en?'l=en':'l=zh'
  const back='./?ticker='
  return <div className="workbench wb-rolling">
    <header className="wb-header"><div className="wb-roll-frame wb-toolbar">
      <div className="wb-brand"><span className="wb-mark">EF</span><div><h1 className="wb-brand-name">Eugene Finance</h1>
        <span className="wb-brand-caption">{en?'Company valuation':'公司估值工作台'}</span></div></div>
      <button type="button" className="wb-button" onClick={()=>setEN(v=>!v)}>{en?'中文':'EN'}</button>
    </div></header>
    <main className="wb-roll-frame"><RollingDesk valuation lang={en?'en':'zh'} other={pool.href} back={back}/></main>
  </div>
}
