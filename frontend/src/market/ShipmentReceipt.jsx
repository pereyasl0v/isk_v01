import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, PackageCheck, Truck, X } from 'lucide-react';
import { request } from './MarketCalculator';
import { displayDate, fmtUnits, moscowToday, previewReceipt, receiptDraft, receiptStatus } from './receipt.mjs';
import './shipmentReceipt.css';

export function Status({receipt}) {
  const status = receipt?.status || 'transit';
  const Icon = status === 'transit' ? Truck : status === 'accepted' ? CheckCircle2 : AlertCircle;
  return <span className={'receipt-status '+status}><Icon size={14}/>{receiptStatus[status]}</span>;
}

export function Difference({value}) {
  return <span className={'receipt-diff '+(value > 0 ? 'plus' : value < 0 ? 'minus' : '')}>
    {value > 0 ? '+' : ''}{fmtUnits(value)}
  </span>;
}

export function ReceiptSummary({receipt}) {
  if (!receipt) return null;
  return <div className="receipt-summary">
    <span>Приёмка <b>{displayDate(receipt.receivedOn)}</b></span>
    <span>Годных <b>{fmtUnits(receipt.good)} шт.</b></span>
    {receipt.defective > 0 && <span className="receipt-defect">Брак <b>{fmtUnits(receipt.defective)} шт.</b></span>}
  </div>;
}

function ReceiptForm({shipment, path, close, saved, busy, setBusy}) {
  const today = moscowToday();
  const [draft,setDraft] = useState(() => receiptDraft(shipment,today));
  const [error,setError] = useState('');
  const [undo,setUndo] = useState(false);
  const preview = previewReceipt(draft.rows);
  const minimum = shipment.data.southGatesArrivalDate || shipment.data.departureDate;
  const accepted = !!shipment.receipt;
  const valid = preview.valid && draft.receivedOn && draft.receivedOn <= today && (!minimum || draft.receivedOn >= minimum);

  function input(row,field,label) {
    return <input type="text" inputMode="numeric" autoComplete="off" maxLength={9}
      aria-label={label+' · '+row.name} value={row[field]} disabled={busy}
      aria-invalid={row[field]==='' || Number(row[field])>100000000 || (field==='defective' && row.excess)}
      onFocus={e=>e.target.select()}
      onChange={e=>{
        const value=e.target.value;
        if(!/^\d*$/.test(value))return;
        setError('');
        setDraft(current=>({...current, rows:current.rows.map(item=>item.id===row.id?{...item,[field]:value}:item)}));
      }}/>;
  }

  async function submit(event) {
    event.preventDefault();
    if (busy || (!undo && !valid)) return;
    setBusy(true);
    setError('');
    const receipt = undo ? null : {
      receivedOn:draft.receivedOn,
      lines:Object.fromEntries(draft.rows.map(row=>[row.id,{received:Number(row.received),defective:Number(row.defective)}])),
    };
    try {
      const result = await request(path+'/receipt','PUT',{revision:shipment.revision ?? 0,receipt});
      saved(result);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  }

  return <form onSubmit={submit}>
    <div className="receipt-top">
      <span className="receipt-icon"><PackageCheck size={23}/></span>
      <div><h2 id="receipt-title">{undo?'Отменить приёмку?':'Приёмка поставки'}</h2><strong>{shipment.name}</strong></div>
      {!undo&&<label>Дата приёмки
        <input type="date" min={minimum} max={today} required value={draft.receivedOn} disabled={busy}
          onChange={e=>{setDraft({...draft,receivedOn:e.target.value});setError('')}}/>
      </label>}
      <button type="button" className="receipt-close" aria-label="Закрыть" onClick={close} disabled={busy}><X size={18}/></button>
    </div>
    {undo ? <p className="receipt-message">Поставка вернётся в статус «В пути». Дата приёмки, полученное количество и брак будут сброшены.</p> :
    <div className="receipt-scroll">
      <table aria-label="Приёмка по товарам">
        <thead><tr>{['Товар','Заказано','Получено','Брак','Расхождение','Годных'].map(text=><th key={text} scope="col">{text}</th>)}</tr></thead>
        <tbody>{preview.lines.map(row=><tr key={row.id}>
          <td>{row.name}{row.article&&<small>{row.article}</small>}</td>
          <td data-label="Заказано">{fmtUnits(row.quantity)}</td>
          <td data-label="Получено">{input(row,'received','Получено')}</td>
          <td data-label="Брак">{input(row,'defective','Брак')}</td>
          <td data-label="Расхождение"><Difference value={row.difference}/></td>
          <td data-label="Годных"><b>{fmtUnits(row.good)}</b></td>
        </tr>)}</tbody>
      </table>
    </div>}
    {!undo&&(!preview.valid || draft.receivedOn && !valid) && <div role="alert">
      {preview.lines.some(row=>row.excess)?'Брак не может превышать полученное количество.':
        !preview.valid?'Укажите целые количества от 0 до 100 000 000.':'Проверьте дату приёмки.'}
    </div>}
    {error&&<div role="alert">{error}</div>}
    <footer>
      {!undo&&<span>Всего годных <b>{fmtUnits(preview.good)} шт.</b></span>}
      {accepted&&!undo&&<button type="button" className="receipt-undo" disabled={busy}
        onClick={()=>{setUndo(true);setError('')}}>Отменить приёмку</button>}
      <div>
        <button type="button" className="mc-button mc-button-light" disabled={busy}
          onClick={undo?()=>{setUndo(false);setError('')}:close}>{undo?'Назад':'Отмена'}</button>
        <button type="submit" className={'mc-button '+(undo?'confirm-undo':'mc-button-primary')} disabled={busy||(!undo&&!valid)}>
          {!undo&&<Check size={16}/>}{busy?'Сохраняем…':undo?'Вернуть в путь':accepted?'Сохранить изменения':'Принять поставку'}
        </button>
      </div>
    </footer>
  </form>;
}

export default function ShipmentReceipt({item,close,saved}) {
  const ref = useRef(null);
  const [busy,setBusy] = useState(false);
  const [shipment,setShipment] = useState(null);
  const [error,setError] = useState('');
  const path = '/purchase-shipments/'+encodeURIComponent(item.id);
  useEffect(()=>{
    const dialog=ref.current;
    let active=true;
    dialog.showModal();
    request(path).then(value=>{if(active)setShipment(value)},err=>{if(active)setError(err.message)});
    return ()=>{active=false;dialog.close()};
  },[path]);
  return <dialog ref={ref} className="receipt-dialog" aria-label="Приёмка поставки"
    onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    {shipment?<ReceiptForm shipment={shipment} path={path} close={close} saved={saved} busy={busy} setBusy={setBusy}/>:
      <div className="receipt-message"><p role="status">{error||'Загружаем поставку…'}</p>
        <button type="button" onClick={close}>Закрыть</button></div>}
  </dialog>;
}
