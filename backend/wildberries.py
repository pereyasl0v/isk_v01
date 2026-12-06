"""Small, read-only client for validating Wildberries FBW Supplies API credentials.

The seller portal's private browser endpoints are intentionally not used here.
"""
from uuid import UUID

import httpx


SUPPLIES_API = "https://supplies-api.wildberries.ru"
COMMON_API = "https://common-api.wildberries.ru"


class WildberriesApiError(Exception):
    """Safe, user-facing Wildberries API error."""

    def __init__(self, message, *, status_code=None, retry_after=0):
        super().__init__(message)
        self.status_code = status_code
        self.retry_after = retry_after


class Wildberries:
    def __init__(self, api_token: str):
        self.api_token = str(api_token or "").strip()

    def _get(self, url, forbidden_message, response_type=dict, *, operation="проверить токен", missing_message=None):
        return self._request(url, forbidden_message, response_type, operation=operation,
                             missing_message=missing_message)

    def _request(self, url, forbidden_message, response_type, *, operation, missing_message=None,
                 params=None, body=None, allow_empty=False):
        if not self.api_token:
            raise WildberriesApiError("Введите API-токен Wildberries.")
        try:
            options = {"headers": {"Authorization": self.api_token},
                       "timeout": 30.0 if allow_empty else 10.0, "follow_redirects": False}
            if body is not None:
                response = httpx.post(url, json=body, **options)
            elif params is not None:
                response = httpx.get(url, params=params, **options)
            else:
                response = httpx.get(url, **options)
        except httpx.TimeoutException:
            raise WildberriesApiError("Wildberries не ответил вовремя. Повторите запрос.") from None
        except httpx.RequestError:
            raise WildberriesApiError("Не удалось связаться с API Wildberries.") from None

        if response.status_code == 204 and allow_empty:
            return response_type()
        if response.status_code == 200:
            try:
                payload = response.json()
            except ValueError:
                raise WildberriesApiError("API Wildberries вернул некорректный ответ.") from None
            if isinstance(payload, response_type):
                return payload
            raise WildberriesApiError("API Wildberries вернул некорректный ответ.")

        if response.status_code == 401:
            raise WildberriesApiError("Wildberries отклонил токен. Проверьте, что это действующий API-токен.")
        if response.status_code == 403:
            raise WildberriesApiError(forbidden_message)
        if response.status_code == 404 and missing_message:
            raise WildberriesApiError(missing_message)
        if response.status_code == 429:
            retry_after = 60
            try:
                retry_after = max(60, min(86400, float(response.headers.get('X-Ratelimit-Retry')
                    or response.headers.get('Retry-After') or 60)))
            except (TypeError, ValueError):
                pass
            raise WildberriesApiError("Wildberries временно ограничил запросы. Повторите позже.",
                                      status_code=429, retry_after=retry_after)
        raise WildberriesApiError(f"Не удалось {operation} Wildberries (HTTP {response.status_code}).")


    def ping_supplies(self):
        payload = self._get(
            f"{SUPPLIES_API}/ping",
            "Токен не имеет доступа к API Поставок. Создайте токен WB с категорией «Поставки».",
        )
        if str(payload.get("Status", "")).upper() != "OK":
            raise WildberriesApiError("Wildberries не подтвердил доступ к API Поставок.")
        return {"status": "OK", "checked_at": payload.get("TS")}

    def seller_sid(self):
        payload = self._get(
            f"{COMMON_API}/api/v1/seller-info",
            "Токен WB не позволяет получить идентификатор продавца (SID).",
        )
        try:
            return str(UUID(payload.get("sid", "")))
        except (ValueError, TypeError, AttributeError):
            raise WildberriesApiError("Wildberries не вернул корректный SID продавца.") from None

    def acceptance_coefficients(self):
        return self._get(
            f"{COMMON_API}/api/tariffs/v1/acceptance/coefficients",
            "Токен WB не даёт доступа к коэффициентам приёмки. Проверьте права токена в кабинете WB.",
            list,
            operation="загрузить тарифы приёмки",
            missing_message=(
                "Метод тарифов приёмки Wildberries сейчас недоступен (HTTP 404). "
                "Пока WB не восстановит доступ, ИСК не сможет загрузить склады и проверить даты через этот метод."
            ),
        )
