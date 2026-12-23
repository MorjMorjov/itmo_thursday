# --- Application namespace and database password -------------------------

resource "kubernetes_namespace_v1" "radar" {
  metadata {
    name = "radar"
  }
}

resource "random_password" "db" {
  length  = 24
  special = false
}

resource "kubernetes_secret_v1" "db" {
  metadata {
    name      = "radar-db"
    namespace = kubernetes_namespace_v1.radar.metadata[0].name
  }
  data = {
    password = random_password.db.result
  }
}

# --- Ingress controller ----------------------------------------------------

resource "helm_release" "traefik" {
  name             = "traefik"
  namespace        = "traefik"
  create_namespace = true
  repository       = "https://traefik.github.io/charts"
  chart            = "traefik"
  version          = "43.3.1"
  timeout          = 600

  values = [yamlencode({
    service = { spec = { type = "NodePort" } }
    ports = {
      web       = { nodePort = 30080 }
      websecure = { expose = { default = false } }
    }
    # Without a load balancer the Ingress would never get an address, and
    # Argo CD would show the application as "Progressing" forever.
    providers           = { kubernetesIngress = { publishedService = { enabled = false } } }
    additionalArguments = ["--providers.kubernetesingress.ingressendpoint.ip=127.0.0.1"]
  })]
}

# --- Monitoring: Prometheus, Grafana, Alertmanager ------------------------

resource "random_password" "grafana" {
  length  = 20
  special = false
}

resource "helm_release" "monitoring" {
  name             = "monitoring"
  namespace        = "monitoring"
  create_namespace = true
  repository       = "https://prometheus-community.github.io/helm-charts"
  chart            = "kube-prometheus-stack"
  version          = "96.9.4"
  timeout          = 900

  values = [yamlencode({
    # kubeadm binds these to localhost on the control node, so Prometheus
    # cannot reach them and would raise false alerts.
    kubeEtcd              = { enabled = false }
    kubeScheduler         = { enabled = false }
    kubeControllerManager = { enabled = false }
    kubeProxy             = { enabled = false }

    prometheus = {
      prometheusSpec = {
        retention          = "3d"
        scrapeInterval     = "60s" # the whole cluster shares one small VM
        evaluationInterval = "60s"
        # Also pick up monitors and rules shipped with the application.
        serviceMonitorSelectorNilUsesHelmValues = false
        ruleSelectorNilUsesHelmValues           = false
        resources                               = { requests = { cpu = "100m", memory = "400Mi" } }
      }
    }

    grafana = {
      adminPassword = random_password.grafana.result
      service       = { type = "NodePort", nodePort = 30300 }
      # Dashboards are readable without a password, changes need the admin.
      "grafana.ini" = { "auth.anonymous" = { enabled = true, org_role = "Viewer" } }
    }

    additionalPrometheusRulesMap = {
      machines = {
        groups = [{
          name = "machines"
          rules = [
            {
              alert       = "MachineCpuHigh"
              expr        = "100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode=\"idle\"}[2m]))) > 85"
              for         = "2m"
              labels      = { severity = "warning" }
              annotations = { summary = "CPU {{ $labels.instance }}: {{ $value | printf \"%.0f\" }}%" }
            },
            {
              alert       = "MachineMemoryHigh"
              expr        = "100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) > 90"
              for         = "2m"
              labels      = { severity = "warning" }
              annotations = { summary = "RAM {{ $labels.instance }}: {{ $value | printf \"%.0f\" }}%" }
            },
            {
              alert       = "MachineDiskHigh"
              expr        = "max by (instance) (100 * (1 - node_filesystem_avail_bytes{fstype=~\"ext4|xfs|btrfs\"} / node_filesystem_size_bytes{fstype=~\"ext4|xfs|btrfs\"})) > 85"
              for         = "2m"
              labels      = { severity = "warning" }
              annotations = { summary = "Disk {{ $labels.instance }}: {{ $value | printf \"%.0f\" }}%" }
            },
          ]
        }]
      }
    }
  })]
}

# --- Continuous delivery: Argo CD ----------------------------------------

resource "helm_release" "argocd" {
  name             = "argocd"
  namespace        = "argocd"
  create_namespace = true
  repository       = "https://argoproj.github.io/argo-helm"
  chart            = "argo-cd"
  version          = "10.20.13"
  timeout          = 900

  values = [yamlencode({
    dex           = { enabled = false }
    notifications = { enabled = false }
    applicationSet = { replicas = 0 } # not used here
    configs = {
      cm = {
        "timeout.reconciliation"  = "60s"  # look for new commits every minute
        "users.anonymous.enabled" = "true" # read-only, see policy.default
      }
      rbac   = { "policy.default" = "role:readonly" }
      params = { "server.insecure" = true }         # plain HTTP inside the VM
    }
    server = {
      service = { type = "NodePort", nodePortHttp = 30081 }
    }
  })]
}

# A local chart instead of kubernetes_manifest: the Application type does not
# exist until Argo CD is installed, and that would break the first plan.
resource "helm_release" "radar_app" {
  name      = "radar-app"
  namespace = "argocd"
  chart     = "${path.module}/charts/radar-app"
  values    = [yamlencode({ repoUrl = var.repo_url })]

  depends_on = [
    helm_release.traefik,
    helm_release.argocd,
    helm_release.monitoring,
    kubernetes_secret_v1.db,
  ]
}
