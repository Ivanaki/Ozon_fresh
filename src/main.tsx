import { StrictMode, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Monitor, Smartphone, Wifi, BatteryFull, Signal } from 'lucide-react';
import App from './App';
import './styles.css';
import './storefront.css';
import './checkout.css';
import './shop.css';

function Root() {
  const params = new URLSearchParams(location.search);
  const demo = params.get('demo') === '1';
  const embedded = params.get('phone') === '1';
  useEffect(() => {
    document.documentElement.classList.toggle('phone-embedded', embedded);
    return () => document.documentElement.classList.remove('phone-embedded');
  }, [embedded]);
  const [phone, setPhone] = useState(() =>
    params.get('desktop') !== '1' && window.matchMedia('(width > 700px)').matches,
  );
  if (!phone || embedded)
    return <App demo={demo} onPhonePreview={embedded ? undefined : () => setPhone(true)} />;
  return (
    <div className="showcase">
      <div className="view-toggle phone-preview-switch" aria-label="Режим просмотра">
        <button onClick={() => setPhone(false)}>
          <Monitor size={17} />
          Компьютер
        </button>
        <button className="selected" aria-pressed="true">
          <Smartphone size={17} />
          Телефон
        </button>
      </div>
      <div className="phone-stage">
        <div className="phone-device">
          <div className="phone-status">
            <b>9:41</b>
            <span className="phone-island" />
            <span>
              <Signal size={14} />
              <Wifi size={14} />
              <BatteryFull size={19} />
            </span>
          </div>
          <iframe
            title="Телефонная версия Ozon Fresh"
            src={`${location.pathname}?${demo ? 'demo=1&' : ''}phone=1`}
          />
          <div className="phone-home" />
        </div>
      </div>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
