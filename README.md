# Радар

Сервис следит за доступностью сайтов: каждые 30 секунд запрашивает каждый адрес, показывает состояние и время ответа. Работает в кластере Kubernetes и обновляется сам после `git push`.

Отчёт о разработке со скриншотами: [REPORT.md](REPORT.md).

## Архитектура

```mermaid
flowchart LR
  user([Браузер]) --> ingress[Traefik Ingress]
  subgraph k8s [Кластер Kubernetes: control + worker]
    ingress --> front[Frontend<br/>Nginx, 2 пода]
    front -->|/api| back[Backend<br/>Node.js, 2 пода]
    back --> db[(PostgreSQL)]
    prom[Prometheus] -->|/metrics, с версии 0.9.0| back
    prom --> graf[Grafana]
    prom --> alert[Alertmanager]
    argo[Argo CD]
  end
  back -->|проверка| sites([Сайты])
  dev([git push]) --> gh[GitHub] --> ci[GitHub Actions]
  ci -->|образы| ghcr[(GHCR)]
  ci -->|новый тег в deploy/| gh
  argo -->|следит за deploy/| gh
  argo -->|обновляет| front & back
```

| Компонент | Технология | Задача |
|---|---|---|
| Frontend | HTML, CSS, JavaScript, Nginx | Интерфейс, проксирует `/api` в backend |
| Backend | Node.js 24 | API и проверка сайтов |
| База данных | PostgreSQL 17 | Сайты, история проверок, сбои |
| Кластер | Kubernetes 1.37 через kind | 1 control-нода и 1 worker-нода |
| Инфраструктура | Terraform | Кластер, Ingress, мониторинг, Argo CD, секреты |
| CI/CD | GitHub Actions, Argo CD | Сборка образов и выкладка |
| Мониторинг | Prometheus, Grafana, Alertmanager | Метрики и алерты |

Две реплики backend не проверяют один сайт дважды: каждая забирает свои сайты запросом с `FOR UPDATE SKIP LOCKED`. Запросы к внутренним адресам запрещены, чтобы через сервис нельзя было обратиться внутрь кластера.

## Версии

| Версия | Что нового |
|---|---|
| 0.5.0 | Добавление, удаление и проверка сайтов |
| 0.7.0 | История проверок и доступность за 24 часа |
| 0.9.0 | Журнал сбоев, метрики и алерты приложения |
| 1.0.0 | Экран радара и проверка по кнопке |

## Как выходит новая версия

1. В `main` попадает код и новый номер в файле `VERSION`.
2. GitHub Actions запускает тесты, собирает образы и отправляет их в GHCR с этим номером.
3. Пайплайн записывает номер в `deploy/kustomization.yaml` и ставит Git-тег.
4. Argo CD раз в минуту проверяет репозиторий и постепенно заменяет поды.

Кластер сам забирает изменения из Git, поэтому GitHub не нужен доступ к нему. Если номер в `VERSION` не менялся, новая версия не выходит.

## Запуск

Нужны Docker, [kind](https://kind.sigs.k8s.io) 0.33 и [Terraform](https://developer.hashicorp.com/terraform/install) 1.9 или новее.

На Linux для kind нужны увеличенные лимиты inotify:

```bash
printf 'fs.inotify.max_user_watches=524288\nfs.inotify.max_user_instances=512\n' | sudo tee /etc/sysctl.d/99-kind.conf
sudo sysctl --system
```

Сначала дождитесь первого успешного запуска пайплайна и сделайте пакеты `radar-backend` и `radar-frontend` публичными в настройках GitHub Packages.

```bash
cd terraform/cluster
terraform init && terraform apply

cd ../platform
terraform init
terraform apply -var repo_url=https://github.com/MorjMorjov/itmo_thursday
```

| Адрес | Что там |
|---|---|
| `http://<IP машины>:8080` | Приложение |
| `http://<IP машины>:3000` | Grafana, просмотр без входа, для изменений логин `admin`, пароль: `terraform output -raw grafana_password` |
| `http://<IP машины>:8081` | Argo CD, просмотр без входа, для изменений логин `admin`, пароль в секрете `argocd-initial-admin-secret` |

Удалить всё: `terraform destroy` в `terraform/cluster`.

## Разработка без кластера

```bash
cd backend
npm test
npm run dev   # http://localhost:5173, данные хранятся в памяти
```

## Структура

```
backend/     API и проверка сайтов
frontend/    интерфейс
deploy/      манифесты Kubernetes, за ними следит Argo CD
terraform/   cluster: кластер; platform: Ingress, мониторинг, Argo CD, секреты
.github/     пайплайн
```
