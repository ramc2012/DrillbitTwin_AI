import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BarChart3, ChevronDown } from 'lucide-react';
import './analytics.css';

export default function AnalyticsNavigation({ items = [] }: { items?: any }) {
    const [expanded,setExpanded] = useState(true);
    const { pathname } = useLocation();
    return <aside className="an-sidebar"><div className="an-brand">Drillbit Twin<small>DIGITAL TWIN</small></div><nav aria-label="Rig navigation">{items.map(item => item.children ? <div key={item.text}><button aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)} className="an-nav-group"><BarChart3 size={18}/>{item.text}<ChevronDown size={15} style={{transform:expanded?'none':'rotate(-90deg)'}}/></button>{expanded && item.children.map(child=><Link className={`an-subnav ${pathname===child.path?'active':''}`} aria-current={pathname===child.path?'page':undefined} key={child.path} to={child.path}><BarChart3 size={15}/>{child.text}</Link>)}</div> : <Link key={item.path} to={item.path}>{item.icon}{item.text}</Link>)}</nav></aside>;
}
