import { chromium } from "@playwright/test"; import fs from "node:fs";
const b=await chromium.launch();const p=await b.newPage({viewport:{width:390,height:844}});const T=process.env.TEMP+"/scr/";
await p.route("**/*",r=>{const u=r.request().url();const z=/image\.tmdb\.org.*\/(z[bc][\d_]+\.jpg)/.exec(u);if(z)return r.fulfill({path:T+z[1]});const m=/\/api\/screening\/(\w+)/.exec(u);if(m)return m[1]=="vibe"?new Promise(k=>setTimeout(k,2500)).then(()=>r.fulfill({json:JSON.parse(fs.readFileSync(T+"vibe.json"))})):r.fulfill({json:JSON.parse(fs.readFileSync(T+m[1]+".json"))});return r.continue()});
p.on("console",m=>m.type()=="error"&&console.log(m.text().slice(0,300)));
await p.goto("http://localhost:3177/privacy/zz/find");await p.waitForTimeout(1500);
await p.getByTestId("screening-search-input").fill("love");await p.waitForTimeout(1200);await p.screenshot({path:process.env.TEMP+"/e1.png"});
await p.getByTestId("ask-wags-vibe").click();await p.waitForTimeout(700);await p.screenshot({path:process.env.TEMP+"/e2.png"});await p.waitForTimeout(2800);await p.screenshot({path:process.env.TEMP+"/e3.png"});
await p.goto("http://localhost:3177/privacy/zz/tfilm");await p.waitForTimeout(1500);await p.getByTestId("title-trailer-button").click();await p.waitForTimeout(1500);await p.screenshot({path:process.env.TEMP+"/e4.png"});await b.close();
