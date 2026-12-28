import { PDFDocument, PDFTextField, PDFCheckBox, PDFDropdown, PDFRadioGroup, PDFOptionList, rgb } from 'pdf-lib';
import { tool, number, choice, string } from './components.js';
import { pagePoint } from './ink.js';

const saved=async doc=>({type:'pdf',mimeType:'application/pdf',data:await doc.save()});
const kinds=new Map([[PDFTextField,'text'],[PDFCheckBox,'checkbox'],[PDFDropdown,'dropdown'],
  [PDFRadioGroup,'radio'],[PDFOptionList,'list']]);

async function addField({data},p) {
  const doc=await PDFDocument.load(data);
  if (!Number.isInteger(p.page) || p.page>doc.getPageCount()) throw Error('Page not found');
  if (!p.name.trim() || p.name.includes('.') || p.name.length>128) throw Error('Use a short field name without dots');
  const page=doc.getPage(p.page-1);
  const form=doc.getForm();
  if (form.getFieldMaybe(p.name)) throw Error('Field name already exists');
  const {left,top,width,height}=p;
  pagePoint(page,left+width,top);
  const origin=pagePoint(page,left,top+height);
  const options={...origin,width,height,rotate:page.getRotation(),borderWidth:1,borderColor:rgb(.28,.38,.52)};
  if (p.kind==='checkbox') {
    const field=form.createCheckBox(p.name);
    field.addToPage(page,options);
    if (p.value==='true') field.check();
    else if (p.value && p.value!=='false') throw Error('Checkbox value must be true or false');
  } else if (p.kind==='label') {
    if (!p.value) throw Error('Enter the text to place');
    const font=await doc.embedFont('Helvetica');
    const size=Math.min(p.size,height*.85,width*p.size/font.widthOfTextAtSize(p.value,p.size));
    if (size<4) throw Error('Draw a wider box for this text');
    page.drawText(p.value,{...pagePoint(page,left,top+size),font,size,rotate:page.getRotation()});
  } else {
    const field=form.createTextField(p.name);
    field.addToPage(page,options);
    field.setFontSize(Math.min(height*.75,p.size));
    if (p.value) field.setText(p.value);
  }
  return saved(doc);
}

async function fill({data},p) {
  const doc=await PDFDocument.load(data);
  const form=doc.getForm();
  const values=JSON.parse(p.fields);
  if (!values || typeof values!=='object' || Array.isArray(values)) throw Error('Expected a JSON object');
  for (const [key,value] of Object.entries(values)) {
    const field=form.getField(key);
    if (field instanceof PDFCheckBox && typeof value==='boolean') value?field.check():field.uncheck();
    else if (field instanceof PDFTextField && ['number','string'].includes(typeof value)) field.setText(String(value));
    else if (field.select && typeof value==='string') field.select(value);
    else throw Error('Unexpected value for field '+key);
  }
  if (p.output==='flattened') form.flatten();
  return saved(doc);
}

export const forms=[
  tool('pdf/form-fields','List field names, types and choices without exposing entered values',async ({data})=>{
    const form=(await PDFDocument.load(data)).getForm();
    const fields=form.getFields().map(field=>({name:field.getName(),kind:kinds.get(field.constructor)??'other',
      readOnly:field.isReadOnly(),options:field.getOptions?.()}));
    return {type:'text',data:JSON.stringify(fields,null,2)};
  },[],'pdf','text'),
  tool('pdf/add-field','Add an editable text field, checkbox or fixed text to a flat page',addField,
    [choice('kind','text','checkbox','label'),{...string('name'),default:'Field1'},
      {...string('value'),required:false,secret:true},number('page',1,1),number('left',10,0),number('top',10,0),
      number('width',100,5),number('height',22,5),number('size',12,4,100)],'pdf'),
  tool('pdf/fill','Fill named fields from a JSON object. Supply {} to flatten existing answers.',fill,
    [{...string('fields'),secret:true},choice('output','flattened','editable')],'pdf')
];
