export class CsvError extends Error {}
// Bounded RFC-style comma CSV: quoted separators and escaped double quotes;
// CRLF/LF, optional BOM. Do not evaluate spreadsheet formulas.
export function parseCsv(input:string):string[][]{
 if(typeof input!=='string'||input.length>32000||input.includes('\0'))throw new CsvError('SIZE')
 const text=input.replace(/^\uFEFF/,'')
 const rows:string[][]=[];let row:string[]=[],field='',state:'start'|'plain'|'quoted'|'closed'='start'
 const append=()=>{if(field.length>500)throw new CsvError('CELL_SIZE');row.push(field);field='';state='start';if(row.length>10)throw new CsvError('COLUMN_COUNT')}
 const finish=()=>{append();rows.push(row);row=[];if(rows.length>101)throw new CsvError('ROW_COUNT')}
 for(let i=0;i<text.length;i++){
  const c=text[i]
  if(state==='quoted'){if(c==='"'){if(text[i+1]==='"'){field+='"';i++}else state='closed'}else field+=c;continue}
  if(c===','){append();continue}
  if(c==='\n'||c==='\r'){if(c==='\r'){if(text[i+1]!=='\n')throw new CsvError('LINE_ENDING');i++}finish();continue}
  if(state==='closed')throw new CsvError('QUOTE')
  if(c==='"'){if(state!=='start')throw new CsvError('QUOTE');state='quoted';continue}
  field+=c;state='plain'
 }
 if(state==='quoted')throw new CsvError('QUOTE')
 if(row.length||field.length||state==='closed'||state==='plain')finish()
 if(rows.length<2)throw new CsvError('EMPTY')
 return rows
}
