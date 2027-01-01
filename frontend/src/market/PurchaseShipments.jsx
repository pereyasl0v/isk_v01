import ShipmentReceipt, { Difference, ReceiptSummary, Status } from "./ShipmentReceipt";
import ScrollTable from "../ScrollTable";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowRight, Calculator, CalendarDays, Download, FileText, Package, Paperclip, PackageCheck, Pencil, Trash2, Truck, Upload } from "lucide-react";
import MarketCalculator, { money, request, routeNames } from "./MarketCalculator";

const basePath = "/purchase-shipments";
const units = new Intl.NumberFormat("ru-RU");
const shipmentPath = id => basePath + "/" + encodeURIComponent(id);
const sizeText = bytes => bytes >= 1024 * 1024
  ? (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " МБ"
  : Math.max(1, Math.ceil(bytes / 1024)) + " КБ";
const documentDate = value => value
  ? new Date(value).toLocaleDateString("ru-RU", { timeZone: "Europe/Moscow" })
  : "—";

function ShipmentDates({data, route}) {
 const dates = [["Дата отправки из Китая", data.departureDate]];
 dates.push([route === "route1" ? "Дата прибытия в Ростов" : "Дата прибытия на Южные ворота", data.southGatesArrivalDate]);
 dates.push(["Дата прибытия в Санкт-Петербург", data.spbArrivalDate]);
 return <dl className="shipment-travel-dates">
  {dates.map(([label, value]) => <div key={label}>
   <dt><CalendarDays size={15} aria-hidden="true"/>{label}</dt>
   <dd>{value ? <time dateTime={value}>{value.split("-").reverse().join(".")}</time> : "Не указана"}</dd>
  </div>)}
 </dl>;
}

async function documentResponse(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || "Не удалось выполнить действие.");
  return data;
}

function ShipmentDocuments({ shipmentId }) {
  const fileInput = useRef(null);
  const path = basePath + "/" + encodeURIComponent(shipmentId) + "/documents";
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch("/api" + path, { credentials: "same-origin" })
      .then(documentResponse)
      .then(data => { if (active) setDocuments(data.documents || []); })
      .catch(err => { if (active) setError(err.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path]);

  async function reload() {
    const data = await documentResponse(
      await fetch("/api" + path, { credentials: "same-origin" })
    );
    setDocuments(data.documents || []);
  }

  async function uploadFiles(files) {
    if (!files?.length) return;
    setError("");
    setMessage("");
    setBusy(true);
    let count = 0;
    try {
      for (const file of Array.from(files)) {
        if (file.size > 15 * 1024 * 1024) throw new Error("Файл " + file.name + " больше 15 МБ.");
        if (!file.size) throw new Error("Файл " + file.name + " пустой.");
        await documentResponse(await fetch("/api" + path, {
          method: "POST",
          credentials: "same-origin",
          headers: {
            "Content-Type": "application/octet-stream",
            "X-File-Name": encodeURIComponent(file.name),
          },
          body: file,
        }));
        count++;
      }
      setMessage(count === 1 ? "Файл прикреплён." : "Прикреплено файлов: " + count + ".");
    } catch (err) {
      setError(err.message);
    } finally {
      try { await reload(); } catch (err) { setError(err.message); }
      setBusy(false);
    }
  }

  async function removeFile(document) {
    if (busy || !window.confirm("Удалить файл «" + document.name + "»?")) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await documentResponse(await fetch("/api" + path + "/" + encodeURIComponent(document.id), {
        method: "DELETE",
        credentials: "same-origin",
      }));
      await reload();
      setMessage("Файл удалён.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="shipment-documents">
    <div className="shipment-documents-heading">
      <div>
        <h2>Документы поставки</h2>
        <p>Накладные, чеки, счета, акты и другие файлы</p>
      </div>
      <span className="shipment-documents-count">{documents.length} / 40 файлов</span>
    </div>
    {loading ? <p className="shipment-documents-empty">Загружаем документы…</p> : documents.length ? (
      <ul className="shipment-document-list">
        {documents.map(doc => <li className="shipment-document" key={doc.id}>
          <FileText size={21} className="shipment-document-icon" />
          <div className="shipment-document-info">
            <strong title={doc.name}>{doc.name}</strong>
            <small>{sizeText(doc.size)} · {documentDate(doc.added_at)}</small>
          </div>
          <a href={"/api" + path + "/" + encodeURIComponent(doc.id)} aria-label={"Скачать " + doc.name} title="Скачать">
            <Download size={17} />
          </a>
          <button type="button" disabled={busy} onClick={() => removeFile(doc)}
            aria-label={"Удалить " + doc.name} title="Удалить">
            <Trash2 size={17} />
          </button>
        </li>)}
      </ul>
    ) : <div className="shipment-documents-empty"><Paperclip size={18} /> Пока нет прикреплённых документов</div>}
    <input
      ref={fileInput}
      type="file"
      multiple
      accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.rtf,.xml,.odt,.ods,.jpg,.jpeg,.png,.webp,.zip"
      className="shipment-hidden-file-input"
      aria-label="Выбрать документы поставки"
      onChange={event => {
        const files = event.target.files;
        uploadFiles(files);
        event.target.value = "";
      }}
    />
    <button type="button" className="mc-button mc-button-light shipment-upload-button"
      disabled={busy || documents.length >= 40} onClick={() => fileInput.current?.click()}>
      <Upload size={16} /> {busy ? "Загрузка…" : "Прикрепить документы"}
    </button>
    <p className="shipment-document-hint">PDF, Word, Excel, CSV, изображения и ZIP · до 15 МБ на файл</p>
    {error && <p className="mc-alert mc-alert-error" role="alert">{error}</p>}
    {message && <p className="mc-alert mc-alert-success" role="status">{message}</p>}
  </section>;
}

function DeleteShipmentDialog({ item, cancel, deleted }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    input.current.focus();
    return () => node.close();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (busy || !password) return;
    setBusy(true);
    setError("");
    try {
      await request(shipmentPath(item.id), "DELETE", { password });
    } catch (err) {
      setBusy(false);
      setPassword("");
      setError(err.message);
      requestAnimationFrame(() => input.current?.focus());
      return;
    }
    deleted(item);
  }

  return <dialog ref={dialog} className="shipment-confirm" aria-labelledby="delete-title"
    aria-describedby="delete-warning" onCancel={e => { e.preventDefault(); if (!busy) cancel(); }}>
    <form onSubmit={submit}>
      <header><span><Trash2 size={20}/></span><h2 id="delete-title">Удалить поставку?</h2></header>
      <p id="delete-warning">Поставка <strong>«{item.name}»</strong> и все её документы будут удалены безвозвратно. Товары без других поставок исчезнут из каталога ИСК. Расчёт сохранится.</p>
      <label htmlFor="delete-password">Пароль от ИСК</label>
      <input ref={input} id="delete-password" type="password" autoComplete="current-password"
        required maxLength={256} disabled={busy} value={password} aria-invalid={!!error}
        onChange={e => { setPassword(e.target.value); setError(""); }}/>
      {error && <div role="alert">{error}</div>}
      <footer>
        <button type="button" className="mc-button mc-button-light" disabled={busy} onClick={cancel}>Отмена</button>
        <button type="submit" className="mc-button confirm-delete" disabled={busy || !password}>
          {busy ? "Удаляем…" : "Удалить поставку"}
        </button>
      </footer>
    </form>
  </dialog>;
}

function ShipmentActions({ item, onDelete, onReceive, compact = false }) {
  return <div className={"shipment-actions"+(compact?" compact":"")}>
    <button type="button" className={"mc-button receipt-open "+(item.receipt?"mc-button-light":"mc-button-primary")}
      onClick={() => onReceive(item)}>
      <PackageCheck size={16}/> {item.receipt ? (compact?"Приёмка":"Изменить приёмку") : (compact?"Принять":"Принять поставку")}
    </button>
    <Link className="mc-button mc-button-light" to={shipmentPath(item.id) + "/edit"} title="Редактировать" aria-label="Редактировать">
      <Pencil size={15} /> <span>Редактировать</span>
    </Link>
    <button type="button" className="mc-button shipment-delete"
      onClick={() => onDelete(item)} aria-label={"Удалить поставку «" + item.name + "»"}>
      <Trash2 size={15} /> <span>Удалить</span>
    </button>
  </div>;
}

export default function PurchaseShipments({ editing = false }) {
  const { shipmentId } = useParams();
  const navigate = useNavigate();
  const path = shipmentId ? shipmentPath(shipmentId) : basePath;
  const [response, setResponse] = useState(null);
  const [pending, setPending] = useState(null);
  const [receiving, setReceiving] = useState(null);
  function openReceipt(item) { setReceiving({path,item}); }
  function savedReceipt(result) {
    setReceiving(null);
    setResponse(previous => {
      if (previous?.path !== path) return previous;
      if (shipmentId) return {...previous, data:result};
      const items = previous.data.items.map(row => {
        if (row.id !== result.id) return row;
        const {data, calculated, name, receipt} = result;
        const route = data.selectedRoute;
        const summary = calculated.summary[route];
        return {...row, name, receipt, route, total:summary.totalRub, quantity:summary.totalQuantity,
          departureDate:data.departureDate, southGatesArrivalDate:data.southGatesArrivalDate, spbArrivalDate:data.spbArrivalDate};
      });
      return {...previous,data:{items}};
    });
  }

  useEffect(() => {
    let active = true;
    setPending(null);
    setReceiving(null);
    request(path).then(
      data => { if (active) setResponse({ path, editing, data }); },
      error => { if (active) setResponse({ path, editing, error: error.message }); },
    );
    return () => { active = false; };
  }, [path, editing]);

  const current = response?.path === path && response.editing === editing ? response : null;
  const shipment = shipmentId ? current?.data : null;
  const items = current?.data?.items;
  const route = shipment?.data.selectedRoute;
  const total = shipment?.calculated.summary[route];
  const receipt = shipment?.receipt;

  function deleted(item) {
    setPending(null);
    if (shipmentId) navigate(basePath, { replace: true });
    else setResponse(previous => previous?.path === basePath && previous.data
      ? { ...previous, data: { items: previous.data.items.filter(row => row.id !== item.id) } }
      : previous);
  }

  if (editing && shipment) return <div className="mc"><MarketCalculator key={shipment.id} shipment={shipment} /></div>;

  return <div className="mc"><div className="mc-page shipments-page">
    <div className="shipment-heading">
      <div>
        {shipmentId && <Link className="shipment-back" to={basePath}><ArrowLeft size={15} /> Все поставки</Link>}
        <div className="receipt-heading"><h1>{shipment?.name || "Поставки"}</h1>{shipment&&<Status receipt={receipt}/>}</div>
      </div>
      {shipment && <ShipmentActions item={shipment} onReceive={openReceipt} onDelete={item => setPending({ path, item })} />}
      {!shipmentId && <Link className="mc-button mc-button-light" to="/market-calculator"><Calculator size={16} /> Перейти к расчётам</Link>}
    </div>
    {!current && <p role="status">Загружаем…</p>}
    {current?.error && <p className="mc-alert mc-alert-error" role="alert">{current.error}</p>}
    {receiving?.path === path && <ShipmentReceipt item={receiving.item} close={()=>setReceiving(null)} saved={savedReceipt}/>}
    {pending?.path === path && <DeleteShipmentDialog item={pending.item} cancel={() => setPending(null)} deleted={deleted}/>}
    {items?.length === 0 && <div className="shipment-empty">
      <Package size={30} /><h2>Поставок пока нет</h2>
      <p>Сформируйте первую поставку из расчёта себестоимости.</p>
    </div>}
    {items?.length > 0 && <ul className="shipment-grid">
      {items.map(item => <li key={item.id} className="shipment-card">
        <div className="shipment-card-heading">
          <span className="shipment-icon"><Truck size={20} /></span>
          <div>
            <Link className="shipment-title" to={shipmentPath(item.id)}>{item.name}</Link>
            <p>{routeNames[item.route]}</p>
          </div>
          <Status receipt={item.receipt}/>
        </div>
        <dl className="shipment-stats">
          <div><dt>Заказано</dt><dd>{units.format(item.quantity)} шт.</dd></div>
          <div><dt>Стоимость партии</dt><dd>{money(item.total)}</dd></div>
        </dl>
        <ReceiptSummary receipt={item.receipt}/>
        <ShipmentDates data={item} route={item.route}/>
        <span className="shipment-document-count"><Paperclip size={14} /> {item.documents_count || 0} документов</span>
        <div className="shipment-card-footer">
          <Link className="shipment-open" to={shipmentPath(item.id)}>Открыть <ArrowRight size={15} /></Link>
          <ShipmentActions compact item={item} onReceive={openReceipt} onDelete={item => setPending({ path, item })} />
        </div>
      </li>)}
    </ul>}
    {shipment && <>
      <section className="shipment-detail">
        <div className="shipment-detail-summary">
          <div>
            <span className="shipment-date"><Truck size={16} />{routeNames[route]}</span>
            <ShipmentDates data={shipment.data} route={route}/>
          </div>
          <dl className="shipment-stats">
            <div><dt>Заказано</dt><dd>{units.format(total.totalQuantity)} шт.</dd></div>
            <div><dt>Стоимость партии</dt><dd>{money(total.totalRub)}</dd></div>
          </dl>
        </div>
        <ReceiptSummary receipt={receipt}/>
        <ScrollTable label="Товары поставки" stickyColumn><table className={receipt?"receipt-details received":"receipt-details"}>
          <thead><tr><th>Товар</th>{!receipt&&<th>Артикул</th>}<th>Заказано</th>
            {receipt&&<><th>Получено</th><th>Брак</th><th>Расхождение</th><th>Годных</th></>}
            <th>{receipt?"За годную шт.":"За штуку"}</th><th>За партию</th></tr></thead>
          <tbody>{shipment.calculated.products.map(product => {
            const actual = receipt?.lines[product.id];
            const cost = actual ? actual.costPerUnit : product[route].costPerUnit;
            return <tr key={product.id}>
              <td>{shipment.catalogLinks?.[product.id]
                ? <Link className="shipment-product-link" to={'/products?product='+encodeURIComponent(shipment.catalogLinks[product.id])}>{product.name}</Link>
                : product.name}{actual&&product.article&&<small>{product.article}</small>}</td>
              {!actual&&<td>{product.article || "—"}</td>}
              <td data-label="Заказано">{units.format(product.quantity)}</td>
              {actual&&<>
                <td data-label="Получено">{units.format(actual.received)}</td>
                <td data-label="Брак" className={actual.defective?"receipt-defect":""}>{units.format(actual.defective)}</td>
                <td data-label="Расхождение"><Difference value={actual.difference}/></td>
                <td data-label="Годных"><b>{units.format(actual.good)}</b></td>
              </>}
              <td data-label="За годную шт.">{cost==null?"—":money(cost)}</td><td data-label="За партию">{money(product[route].totalRub)}</td>
            </tr>;
          })}</tbody>
        </table></ScrollTable>
      </section>
      <ShipmentDocuments shipmentId={shipment.id} />
    </>}
  </div></div>;
}
