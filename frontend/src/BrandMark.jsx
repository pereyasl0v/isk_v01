import mark from './assets/isk-mark.webp';

export default function BrandMark({className=''}){
 return <img className={'isk-mark '+className} src={mark} width="256" height="256" alt="" aria-hidden="true" draggable="false"/>;
}
