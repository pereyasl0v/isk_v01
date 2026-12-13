import {useEffect,useState} from 'react';
import ProductDetails from './ProductDetails';

export default function ProductCatalogView({products,marketplace='ozon',accountId,Table,Filter,loaded=true,notice}){
 const [query,setQuery]=useState('');
 const [selected,setSelected]=useState(null);
 useEffect(()=>{setSelected(null);setQuery('')},[accountId]);
 const term=query.trim().toLocaleLowerCase('ru');
 const rows=products.filter(product=>[product.name,product.offer_id,product.id,...(product.barcodes||[])].join(' ').toLocaleLowerCase('ru').includes(term));
 const wb=marketplace==='wb';
 return <><section className="panel">
  <div className="panel-title"><h3>Каталог товаров</h3><span className="badge">{rows.length} карточек</span></div>
  <Filter value={query} set={setQuery} placeholder="Поиск по названию, артикулу или коду товара"/>
  {notice&&<p className="notice" role="status">{notice}</p>}
  {!loaded?<p className="muted" role="status">Читаем сохранённые товары…</p>:<Table label="Каталог товаров" rows={rows} onRowClick={setSelected}
   empty={query?'Товары не найдены':'Товары пока не загружены'} columns={[
    ['name','Название'],
    ['id','Артикул',(value,row)=>{
     const external=wb?row.id:row.sku;
     return external?<a href={wb?`https://www.wildberries.ru/catalog/${encodeURIComponent(String(external))}/detail.aspx`:`https://www.ozon.ru/product/${encodeURIComponent(String(external))}/`}
      target="_blank" rel="noopener noreferrer" className="font-medium text-emerald-800 hover:underline"
      onClick={event=>event.stopPropagation()} title={'Открыть карточку товара на '+(wb?'Wildberries':'Ozon')}>{value||'—'}</a>:(value||'—');
    }],
   ]}/>}
 </section>
 {selected&&<ProductDetails key={accountId+':'+selected.id} product={selected} marketplace={marketplace} onClose={()=>setSelected(null)}/>}
 </>;
}
