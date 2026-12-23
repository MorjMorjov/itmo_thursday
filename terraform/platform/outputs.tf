output "grafana_password" {
  description = "Password of the Grafana user admin"
  value       = random_password.grafana.result
  sensitive   = true
}
