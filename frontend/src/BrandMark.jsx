const mark='/assets/isk-mark.svg?v=4';

export default function BrandMark({className=''}) {
  return (
    <img
      className={`isk-mark ${className}`.trim()}
      src={mark}
      width="256"
      height="256"
      alt=""
      aria-hidden="true"
      draggable="false"
    />
  );
}
