const mark='/assets/isk-mark.svg';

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
