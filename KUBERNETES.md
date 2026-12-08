# Kubernetes no Painel Garagem

## O que é (para explicar ao professor)
Docker roda containers. **Kubernetes gerencia** containers: mantém o número de cópias que você pediu, recria se alguma cair e distribui o tráfego.

| Peça | O que faz | No nosso projeto |
|---|---|---|
| **Pod** | um container rodando | cada cópia da API ou do site |
| **Deployment** | "quero N cópias desta imagem rodando" | `backend-deployment.yml` (API, 1 cópia) e `frontend-deployment.yml` (site, 2 cópias) |
| **Service** | endereço interno fixo para os pods | `backend-service.yml` e `frontend-service.yml` |
| **Ingress** | porta de entrada de fora | `ingress.yml`: `http://localhost` → site, `/api` → API |
| **Secret** | guarda segredos fora do código | `garagem-env`, criado a partir do `api/.env` |

Fluxo: navegador → Ingress → Service → Pod.

## Antes de começar (uma vez)
1. Docker Desktop → **Settings → Kubernetes → Enable Kubernetes** → Apply. Espere ficar verde.
2. Ingress nginx (se o professor já instalou na aula, pule):
   ```
   kubectl apply -f https://raw.githubusercontent.com/kubernetes/ingress-nginx/controller-v1.12.1/deploy/static/provider/cloud/deploy.yaml
   ```
3. Pare o `docker compose` (`docker compose down`) para liberar portas e memória.

## Passo a passo (na raiz do projeto)
```
# 1) imagens (o site precisa ser reconstruído: o front agora fala com /api)
docker build -t garagem-api:1.0 ./api
docker build -t garagem-front:1.0 ./frontend

# 2) segredos (valores do .env SEM aspas)
kubectl create secret generic garagem-env --from-env-file=api/.env

# 3) aplicar: Deployments -> Services -> Ingress
kubectl apply -f k8s/backend-deployment.yml -f k8s/frontend-deployment.yml
kubectl apply -f k8s/backend-service.yml -f k8s/frontend-service.yml
kubectl apply -f k8s/ingress.yml
```
Abra **http://localhost** (sem número de porta).

## Roteiro para mostrar
```
kubectl get pods                                   # 3 pods: 1 da API e 2 do site, todos Running
kubectl get deployments,services,ingress           # as peças
kubectl scale deployment garagem-front --replicas=3   # escala o site: 3 cópias
kubectl delete pod <nome-de-um-pod-garagem-front>     # apaga um pod: o Kubernetes cria outro sozinho
kubectl logs deployment/garagem-api                # log da API
```
Para encerrar: `kubectl delete -f k8s/` e `kubectl delete secret garagem-env`.

## Observações
- API com **1 cópia** porque o banco é SQLite dentro do pod (`emptyDir`: os dados duram enquanto o pod existir). Em produção seria o Postgres (Supabase), e aí a API poderia ter várias cópias.
- `imagePullPolicy: Never` = usa a imagem local, por isso o `docker build` antes.
- Se um pod ficar `ErrImageNeverPull`, faltou construir a imagem (ou o Kubernetes não é o do Docker Desktop).
- Se ficar `CrashLoopBackOff` na API: `kubectl logs deployment/garagem-api` (geralmente falta o Secret).
- Se `http://localhost` não abrir: confira `kubectl get pods -n ingress-nginx` (o controlador precisa estar Running).
