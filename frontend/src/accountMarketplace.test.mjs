import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('./main.jsx',import.meta.url),'utf8');
const connection=source.split('function Connection(){')[1]?.split('function Logs(){')[0];
const lucideImport=source.match(/import\s*\{([^}]+)\}\s*from\s*['"]lucide-react['"]/);

test('account directory imports every displayed marketplace menu icon',()=>{
  assert.ok(connection,'Account directory component must exist');
  assert.ok(lucideImport,'lucide-react named imports must exist');
  const imports=new Set(lucideImport[1].split(',').map(name=>name.trim().split(/\s+as\s+/).pop()));
  for(const icon of ['Plus','ChevronDown','ArrowRight','CircleCheck','LogOut','Plug','X']){
    if(new RegExp(`<${icon}(?:\\s|\\/|>)`).test(connection)){
      assert.ok(imports.has(icon),`<${icon}/> is used in Connection but missing from lucide-react import; the page will be blank at runtime`);
    }
  }
});

test('WB cabinet flow connects through a supplies API token and keeps Ozon unchanged',()=>{
  assert.match(connection,/chooseMarketplace\('ozon'\)/);
  assert.match(connection,/chooseMarketplace\('wb'\)/);
  assert.match(connection,/api\('\/connect'/);
  assert.match(connection,/api\('\/wb\/connect',\{account_id:wbAccount\?\.id,api_token:key\.trim\(\)\}\)/);
  assert.match(connection,/API-токен Wildberries/);
  assert.doesNotMatch(connection,/Client ID \/ ID кабинета WB/);
  assert.match(connection,/категорией «Поставки»/);
  assert.doesNotMatch(connection,/кабинет WB не создаётся/);
});

test('only a green upper-right indicator marks the selected account',()=>{
  const styles=readFileSync(new URL('./accountMarketplace.css',import.meta.url),'utf8');
  assert.match(connection,/selected&&<span className="marketplace-account-indicator"/);
  assert.match(connection,/aria-label="Выбранный кабинет"/);
  assert.match(styles,/\.marketplace-account-indicator\{position:absolute;top:16px;right:16px;/);
  assert.match(styles,/background:#23a36a/);
  assert.doesNotMatch(connection,/Активный|Подключён|>Выбран</);
  assert.doesNotMatch(connection,/marketplace-account-current|marketplace-selected-button|marketplace-active-connection/);
  assert.match(connection,/!selected&&<button/);

});

test('Ozon letters are optically centered in every blue square',()=>{
  const styles=readFileSync(new URL('./accountMarketplace.css',import.meta.url),'utf8');
  assert.match(styles,/\.marketplace-symbol-ozon \.marketplace-symbol-text\{[^}]*letter-spacing:0;transform:translate\(-1px,-2px\)/);
  assert.equal((connection.match(/className="marketplace-symbol-text">oz<\/span>/g)||[]).length,3,
    'Ozon labels in menu, account card, and form share the same alignment');
});


test('credential removal targets the card and the directory only shows connected accounts',()=>{
  assert.match(connection,/onClick=\{\(\)=>confirmRemoval\(account\)\}/);
  assert.match(connection,/api\(account.marketplace==='wb'\?'\/wb\/disconnect':'\/disconnect',\{account_id:account.id\}\)/);
  assert.match(connection,/<dialog ref=\{removeDialog\}/);
  assert.doesNotMatch(connection,/Отключённые кабинеты/);
  assert.match(connection,/filter\(account=>account.connected\)/);
});

import {accountLabel} from './account-label.mjs';

test('marketplace cabinet names never expose identifiers',()=>{
 assert.equal(accountLabel({marketplace:'wb',sid:'private-sid',client_id:'private-id'}),'Кабинет ВБ');
 assert.equal(accountLabel({marketplace:'ozon',client_id:'123456'}),'Кабинет Ozon');
 assert.equal(accountLabel({client_id:'legacy-id'}),'Кабинет Ozon');
});
