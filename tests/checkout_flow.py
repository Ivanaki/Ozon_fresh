"""Browser actions shared by the basket and planner regression scripts."""
import re
from playwright.sync_api import expect


def saved(page):
    return page.evaluate("JSON.parse(localStorage.getItem('fresh-week-v1'))")


def saved_plan(envelope):
    return envelope['shop']['drafts'][envelope['week']]['plan']


def choose_slots(container):
    for row in container.locator('.shop-delivery-row').all():
        button = row.get_by_role('button', name=re.compile('^Выбрать время'))
        if button.count():
            button.click()
            row.get_by_role('radio').first.check()


def add_ration(page):
    page.locator('.menu-total-bar').get_by_role('button', name=re.compile('корзин')).click()
    dialog = page.get_by_role('dialog', name='Адрес доставки')
    if dialog.count():
        dialog.get_by_role('button', name='Использовать демоадрес').click()
        dialog.get_by_role('button', name='Сохранить адрес').click()
    expect(page.get_by_role('heading', name='Корзина', exact=True)).to_be_visible()


def fill_checkout(page):
    for ration in page.locator('.cart-ration').all():
        choose_slots(ration)
    page.get_by_role('button', name='Перейти к оформлению').click()
    expect(page.get_by_role('heading', name='Оформление заказа')).to_be_visible()


def pay(page):
    page.get_by_role('button', name=re.compile(r'^Оплатить .+ ₽$')).click()
    expect(page.get_by_role('heading', name='Заказ оплачен')).to_be_visible()
