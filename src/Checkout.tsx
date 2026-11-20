import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { MapPin } from 'lucide-react';
import { addressLabel, demoAddress, emptyAddress, type DeliveryAddress } from '../shared/checkout';
import { Modal } from './Modal';

type Errors = Record<string, string>;
const mapAddresses = [
  { address: demoAddress, x: '36%', y: '28%' },
  { address: { ...emptyAddress, street: 'Арбат', house: '24' }, x: '27%', y: '54%' },
  { address: { ...emptyAddress, street: 'Мясницкая улица', house: '20' }, x: '59%', y: '34%' },
];
function Field({
  label,
  error,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  error?: string;
}) {
  return (
    <div className="checkout-field">
      <label htmlFor={props.id}>
        {label}
        {props.required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        {...props}
        aria-invalid={!!error}
        aria-describedby={error ? `${props.id}-error` : props['aria-describedby']}
      />
      {error && (
        <p className="checkout-error" id={`${props.id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function AddressDialog({
  address,
  demo,
  onSave,
  onClose,
}: {
  address: DeliveryAddress | null;
  demo: boolean;
  onSave: (address: DeliveryAddress) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState({ ...(address ?? emptyAddress) });
  const [errors, setErrors] = useState<Errors>({});
  const [mapOpen, setMapOpen] = useState(() => window.matchMedia('(min-width: 641px)').matches);
  const [pin, setPin] = useState<number | null>(null);
  const mapAddress = pin === null ? null : mapAddresses[pin].address;
  const validate = (key: keyof DeliveryAddress, value: string) =>
    (key === 'city' || key === 'street') && value.trim().length < 2
      ? 'Введите не меньше двух символов.'
      : key === 'house' && !value.trim()
        ? 'Укажите номер дома, при необходимости — корпус или строение.'
        : '';
  function field(
    key: keyof DeliveryAddress,
    label: string,
    maxLength: number,
    autoComplete?: string
  ) {
    return (
      <Field
        key={key}
        id={`address-${key}`}
        name={key}
        label={label}
        maxLength={maxLength}
        autoComplete={autoComplete}
        value={draft[key]}
        required={['city', 'street', 'house'].includes(key)}
        error={errors[key]}
        onChange={(e) => {
          setDraft({ ...draft, [key]: e.target.value });
          setErrors((previous) => ({ ...previous, [key]: '' }));
        }}
        onBlur={() => setErrors((previous) => ({ ...previous, [key]: validate(key, draft[key]) }))}
      />
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = Object.fromEntries(
      Object.entries(draft).map(([key, value]) => [
        key,
        validate(key as keyof DeliveryAddress, value),
      ])
    );
    setErrors(next);
    const invalid = Object.keys(next).find((key) => next[key]);
    if (invalid) {
      document.getElementById(`address-${invalid}`)?.focus();
      return;
    }
    onSave(
      Object.fromEntries(
        Object.entries(draft).map(([key, value]) => [key, value.trim()])
      ) as DeliveryAddress
    );
  }
  return (
    <Modal label="Адрес доставки" onClose={onClose} focusField wide>
      <form
        className="dialog-content checkout-dialog"
        onSubmit={submit}
        noValidate
        aria-labelledby="address-title"
      >
        <h2 id="address-title">Адрес доставки</h2>
        <div className="address-dialog-layout">
          <details
            className="address-map-panel"
            open={mapOpen}
            onToggle={(event) => setMapOpen(event.currentTarget.open)}
          >
            <summary>Выбрать на карте</summary>
            <div className="address-map">
              <img
                src="/storefront/moscow-demo-map.webp"
                width="960"
                height="838"
                alt="Карта центра Москвы"
              />
              {mapAddresses.map(({ address, x, y }, index) => (
                <button
                  key={address.street}
                  type="button"
                  className="address-map-pin"
                  style={{ left: x, top: y }}
                  aria-label={addressLabel(address)}
                  aria-pressed={pin === index}
                  onClick={() => setPin(index)}
                >
                  <MapPin size={21} />
                </button>
              ))}
              <p className="address-map-credit">
                ©{' '}
                <a
                  href="https://commons.wikimedia.org/wiki/File:Map_of_Moscow_center.png"
                  target="_blank"
                  rel="noreferrer"
                >
                  OpenStreetMap contributors
                </a>{' '}
                ·{' '}
                <a
                  href="https://creativecommons.org/licenses/by-sa/2.0/"
                  target="_blank"
                  rel="noreferrer"
                >
                  CC BY-SA 2.0
                </a>
              </p>
            </div>
            <div className="address-map-action">
              {mapAddress && <p role="status">{addressLabel(mapAddress)}</p>}
              <button
                className="secondary full"
                type="button"
                disabled={!mapAddress}
                onClick={() => {
                  if (!mapAddress) return;
                  setDraft({ ...mapAddress });
                  setErrors({});
                  document.getElementById('address-apartment')?.focus();
                }}
              >
                Привезти сюда
              </button>
            </div>
          </details>
          <div className="address-dialog-fields">
            {demo && (
              <button
                type="button"
                className="text-button checkout-demo-fill"
                onClick={() => {
                  setDraft({ ...demoAddress });
                  setErrors({});
                }}
              >
                Использовать демоадрес
              </button>
            )}
            {field('city', 'Город', 80, 'shipping address-level2')}
            {field('street', 'Улица', 120, 'shipping address-line1')}
            {field('house', 'Дом, корпус или строение', 30, 'shipping address-line2')}
            <div className="checkout-field-grid">
              {field('apartment', 'Квартира / офис', 20)}
              {field('entrance', 'Подъезд', 20)}
              {field('floor', 'Этаж', 20)}
              {field('intercom', 'Домофон', 30)}
            </div>
            <div className="checkout-field">
              <label htmlFor="address-comment">Комментарий курьеру</label>
              <textarea
                id="address-comment"
                name="comment"
                maxLength={300}
                rows={2}
                value={draft.comment}
                onChange={(e) => setDraft({ ...draft, comment: e.target.value })}
              />
            </div>
            <button type="submit" className="primary full">
              Сохранить адрес
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
