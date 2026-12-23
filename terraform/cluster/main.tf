terraform {
  required_version = ">= 1.9"
}

variable "node_image" {
  description = "Kubernetes version of the nodes, pinned by digest for kind v0.33.0"
  type        = string
  default     = "kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5"
}

# kind has no official provider, so Terraform drives its CLI and tracks the
# config: changing kind.yaml or the node image recreates the cluster.
resource "terraform_data" "cluster" {
  input            = "radar"
  triggers_replace = [filesha256("${path.module}/kind.yaml"), var.node_image]

  provisioner "local-exec" {
    command = "kind create cluster --config '${abspath(path.module)}/kind.yaml' --image '${var.node_image}' --wait 180s"
  }

  provisioner "local-exec" {
    when    = destroy
    command = "kind delete cluster --name ${self.input}"
  }
}

output "context" {
  value = "kind-${terraform_data.cluster.output}"
}
