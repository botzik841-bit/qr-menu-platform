import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const read=name=>readFileSync(new URL("../public/"+name+".html",import.meta.url),"utf8");
const snippets=["menu","dashboard","price-list"].map(name=>read(name).match(/\/\* TR_MENU_PRICE_START \*\/([\s\S]+?)\/\* TR_MENU_PRICE_END \*\//)?.[1]);
test("guest cart, editor and A4 price list use identical offline Turkish price parsing",()=>{
 assert.ok(snippets[0]);assert.ok(snippets.every(s=>s===snippets[0]));
 const {trMenuPrice:p,trMenuPriceLabel:label}=runInNewContext(snippets[0]+";({trMenuPrice,trMenuPriceLabel})");
 for(const [value,expected] of [[0,0],[125.5,125.5],["125,50",125.5],["125.50",125.5],["1.250,50",1250.5],["1.250,50 ₺",1250.5],["₺ 1.250,50",1250.5],["1.250",1250],["1.234.567,89 TL",1234567.89],[" 40 TRY ",40]]){
  assert.equal(p(value),expected,String(value));
 }
 for(const value of [null,undefined,""," ","200 / 250","1,250","12.34,56","1.2.3","-20","3 EUR",[],true,"1e3"]){
  assert.ok(Number.isNaN(p(value)),String(value));
 }
 assert.equal(label("1.250,50 ₺"),"1.250,5 ₺");
 assert.equal(label("1.250,50 ₺","₺",2),"1.250,50 ₺");
 assert.equal(label("200 / 250 TL"),"200 / 250 TL");
 assert.equal(label("200 / 250"),"200 / 250 ₺");
 assert.equal(label(null),null);
 assert.ok(Number.isNaN(p("1.250 TL","€")));
 assert.match(read("menu"),/const numericPrice=trMenuPrice\(item\[1\]/);
 assert.match(read("menu"),/const price=trMenuPrice\(item\[1\]/);
 assert.match(read("dashboard"),/const value=trMenuPrice\(item\[1\]/);
 assert.match(read("price-list"),/return trMenuPriceLabel\(value,currency,2\)/);
});
