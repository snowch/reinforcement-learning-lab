import {expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Browser helpers exercise only the public learner controls; never import the
// implementation or substitute a worker response.
export const field=(p,id)=>p.locator('#python-'+id);
export const button=(p,name)=>p.getByRole('button',{name,exact:true});
export const close=(actual,expected,precision=5)=>expect(Number(actual)).toBeCloseTo(expected,precision);
export const sum=items=>items.reduce((a,b)=>a+b,0);
export const mean=items=>sum(items)/items.length;
export const pyValue=text=>JSON.parse(text.replaceAll("'",'"').replace(/\bNone\b/g,'null').replace(/\bTrue\b/g,'true').replace(/\bFalse\b/g,'false'));

export async function fitsViewport(p){
 expect(await p.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth)).toBe(true);
}
export async function open(p,slug,{navigate=true}={}){
 if(navigate)await p.goto('lessons/'+slug+'/');
 await expect(p).toHaveURL(new RegExp('/lessons/'+slug+'/$'));
 await expect(button(p,'Run code')).toBeEnabled({timeout:30000});
 await expect(button(p,'Stop')).toBeDisabled();
 await expect(field(p,'source')).toBeEditable();
 await expect(field(p,'output')).toHaveText('');
 await expect(field(p,'status')).toContainText(/Ready/);
 expect(await p.locator('#experiment').count()).toBe(0);
 await fitsViewport(p);
 return field(p,'source').inputValue();
}
export async function run(p,{failed=false}={}){
 await button(p,'Run code').click();
 await expect(field(p,'status')).toContainText(failed?/Run failed/:/Run complete/,{timeout:180000});
 const out=await field(p,'output').textContent();
 expect(out).not.toContain('Output limit reached');
 if(failed)expect(out).toContain('AssertionError');
 await fitsViewport(p);
 return out;
}
export async function exercise(p){await field(p,'draft').selectOption('exercise');return field(p,'source').inputValue();}
export async function edit(p,from,to){
 const source=await field(p,'source').inputValue();
 expect(source).toContain(from);
 const edited=source.replace(from,to);
 expect(edited).not.toBe(source);await field(p,'source').fill(edited);
 return edited;
}
export async function archive(p){
 const details=p.getByText('Source and run details',{exact:true});
 if(!await details.evaluate(el=>el.parentElement.open))await details.click();
 const pending=p.waitForEvent('download',{timeout:15000});
 await button(p,'Download run').click();
 const file=await pending;expect(file.suggestedFilename()).toMatch(/-run\.json$/);
 return JSON.parse(await readFile(await file.path(),'utf8'));
}
