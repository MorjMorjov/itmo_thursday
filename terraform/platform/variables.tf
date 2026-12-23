variable "repo_url" {
  description = "HTTPS address of the public Git repository Argo CD deploys from"
  type        = string
  validation {
    condition     = startswith(var.repo_url, "https://")
    error_message = "Use the https:// address of the repository."
  }
}

variable "kubeconfig" {
  type    = string
  default = "~/.kube/config"
}

variable "context" {
  type    = string
  default = "kind-radar"
}
