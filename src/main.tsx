import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Monitor, Smartphone, Wifi, BatteryFull, Signal } from 'lucide-react';
import App from './App';
import './styles.css';

function Root() {
  const embedded = new URLSearchParams(location.search).get('phone') === '1';
  const [phone, setPhone] = useState(false);
  if (!phone || embedded)
    return <App onPhonePreview={embedded ? undefined : () => setPhone(true)} />;
  return (
    <div className="showcase">
      <div className="showcase-toolbar">
        <div className="showcase-brand">
          <strong>Ozon fresh</strong>
          <span>Рацион на неделю</span>
        </div>
        <div className="view-toggle" aria-label="Вид демонстрации">
          <button onClick={() => setPhone(false)}>
            <Monitor size={17} />
            Компьютер
          </button>
          <button className="selected" aria-pressed="true">
            <Smartphone size={17} />
            Телефон
          </button>
        </div>
      </div>
      <div className="phone-stage">
        <div className="phone-side">
          <span className="mini-leaf">f</span>
          <h1>
            Вся неделя.
            <br />В вашем кармане.
          </h1>
          <p>
            Та же еда, те же настройки.
            <br />
            Попробуйте собрать свой рацион.
          </p>
          <span className="phone-hint">Интерактивная мобильная версия</span>
        </div>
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
          <iframe title="Телефонная версия Ozon Fresh" src={`${location.pathname}?phone=1`} />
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
