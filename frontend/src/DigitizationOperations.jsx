import {BarChart3} from 'lucide-react';
import {DigitizationSection} from './DigitizationLayout';
import ScrollTable from './ScrollTable';

const format=new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2});
const money=value=>value==null||!Number.isFinite(Number(value))?'—':format.format(Number(value))+' ₽';

export default function DigitizationOperations({title,rows,nameLabel='Официальное название операции',countLabel='Строк'}){
 return <DigitizationSection title={title} last>
  {!rows.length?<div className="empty"><BarChart3 size={34}/><h3>Нет начислений</h3><p>За выбранный период начислений нет.</p></div>
   :<ScrollTable label={title}><table className="digitization-operations-table">
    <thead><tr><th>{nameLabel}</th><th>{countLabel}</th><th>Сумма итого</th></tr></thead>
    <tbody>{rows.map((row,index)=><tr key={row.key||row.name||index}><td>{row.name}</td><td>{row.count??'—'}</td><td>{money(row.amount)}</td></tr>)}</tbody>
   </table></ScrollTable>}
 </DigitizationSection>;
}
