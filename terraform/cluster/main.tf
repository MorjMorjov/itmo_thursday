terraform {
  required_version = ">= 1.9"
}

# k3d has no official provider, so Terraform drives its CLI and tracks the
# config: changing k3d.yaml recreates the cluster.
resource "terraform_data" "cluster" {
  input            = "radar"
  triggers_replace = filesha256("${path.module}/k3d.yaml")

  provisioner "local-exec" {
    command = "k3d cluster create --config '${abspath(path.module)}/k3d.yaml'"
  }

  provisioner "local-exec" {
    when    = destroy
    command = "k3d cluster delete ${self.input}"
  }
}

output "context" {
  value = "k3d-${terraform_data.cluster.output}"
}
