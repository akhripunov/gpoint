import { createElement as h } from 'react';
export function CommentRow({name,text,createdAt,avatar,actions,lang='en'}:{name:string;text:string;createdAt:string;avatar?:React.ReactNode;actions?:React.ReactNode;lang?:string}) {
  return h('div',{className:'post-comment'},avatar,
    h('div',null,h('strong',null,name),' ',h('time',{dateTime:createdAt},new Date(createdAt).toLocaleString(lang)) ,h('p',null,text)),actions);
}
